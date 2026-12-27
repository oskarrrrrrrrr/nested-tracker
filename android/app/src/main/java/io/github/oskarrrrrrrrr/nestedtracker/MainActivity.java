package io.github.oskarrrrrrrrr.nestedtracker;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.util.Base64;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Shows the web pages. Without a home server it uses the copy built into the app and keeps the data on the phone.
 * With one, it opens the server's own page, which syncs, and which keeps working offline by itself.
 */
public class MainActivity extends Activity {
    /** A made-up address (reserved by Google for this) that never leaves the phone: requests to it are answered from the app's files */
    static final String LOCAL = "https://appassets.androidplatform.net/";
    static final int PICK = 1, SAVE = 2;

    private WebView web;
    private ValueCallback<Uri[]> picked;
    private byte[] saving;
    private boolean loaded, wantStreaks;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web = new WebView(this);
        web.setBackgroundColor(Habits.load(this).light ? 0xFFFFFFFF : 0xFF000000);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);                             // the app has its own font_size setting
        web.addJavascriptInterface(new Bridge(), "NestedApp");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Files());
        colours();
        if (BuildConfig.DEBUG && "widget".equals(getIntent().getAction())) { setContentView(HabitWidget.views(this, 8).apply(this, null)); return; }   // lets the tests see the widget
        wantStreaks = "streaks".equals(getIntent().getAction());
        web.loadUrl(home());                            // the pages remember where you were
        Reminder.schedule(this);
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (!"streaks".equals(i.getAction())) return;
        if (loaded) web.evaluateJavascript("window.nestedStreaks && nestedStreaks()", null); else wantStreaks = true;
    }

    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }

    /** Back closes what's open, then goes up a sheet, and leaves the app from Home */
    @Override public void onBackPressed() {
        web.evaluateJavascript("!!(window.nestedBack && nestedBack())", done -> { if (!"true".equals(done)) moveTaskToBack(true); });
    }

    private String server() { return Habits.prefs(this).getString("server", ""); }
    private String home() { return server().isEmpty() ? LOCAL : server(); }
    /** Only our own pages may use the bridge, so only they are opened in here */
    private boolean ours(Uri u) { Uri h = Uri.parse(home()); return "https".equals(u.getScheme()) && h.getAuthority().equals(u.getAuthority()); }

    @SuppressWarnings("deprecation")
    private void colours() {
        boolean light = Habits.load(this).light;
        getWindow().setStatusBarColor(light ? 0xFFFFFFFF : 0xFF000000);
        getWindow().setNavigationBarColor(light ? 0xFFFFFFFF : 0xFF000000);
        getWindow().getDecorView().setSystemUiVisibility(light ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
    }

    private void say(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    /* ---------- what the pages can ask for ---------- */
    private class Bridge {
        @JavascriptInterface public void habits(String json) {
            runOnUiThread(() -> {
                if (json.equals(Habits.prefs(MainActivity.this).getString("habits", ""))) return;
                Habits.prefs(MainActivity.this).edit().putString("habits", json).apply();
                colours();
                HabitWidget.refresh(MainActivity.this);
                Reminder.schedule(MainActivity.this);
                if (!Habits.load(MainActivity.this).reminder.isEmpty() && Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                    requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 3);
            });
        }

        @JavascriptInterface public void save(String name, String base64) {
            byte[] data = Base64.decode(base64, Base64.DEFAULT);
            runOnUiThread(() -> {
                saving = data;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, name), SAVE);
                } catch (ActivityNotFoundException e) { say("This phone has no app for saving files."); }
            });
        }

        @JavascriptInterface public void server() { runOnUiThread(MainActivity.this::askServer); }
    }

    private void askServer() {
        EditText t = new EditText(this);
        t.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        t.setHint("https://name.tailnet.ts.net");
        t.setText(server());
        FrameLayout f = new FrameLayout(this);
        int p = Math.round(20 * getResources().getDisplayMetrics().density);
        f.setPadding(p, 0, p, 0);
        f.addView(t);
        AlertDialog.Builder b = new AlertDialog.Builder(this).setTitle("Home server").setView(f).setNegativeButton("Cancel", (d, w) -> d.cancel())
            .setOnCancelListener(d -> { if ("about:blank".equals(web.getUrl())) web.loadUrl(home()); })
            .setMessage("Syncs this app with your website. Sheets already on this phone aren't sent across: export a backup first, then import it once you're connected.")
            .setPositiveButton("Connect", (d, w) -> {
                String a = t.getText().toString().trim();
                if (!a.contains("://")) a = "https://" + a;
                Uri u = Uri.parse(a);
                if (!"https".equals(u.getScheme()) || u.getHost() == null || u.getHost().isEmpty()) { say("Use the https:// address that Tailscale gave you."); d.cancel(); return; }
                go("https://" + u.getAuthority() + "/");
            });
        if (!server().isEmpty()) b.setNeutralButton("Disconnect", (d, w) -> go(""));
        b.show();
    }

    private void go(String server) { Habits.prefs(this).edit().putString("server", server).apply(); loaded = false; web.loadUrl(home()); }

    /* ---------- loading pages ---------- */
    private class Pages extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!u.toString().startsWith(LOCAL)) return null;
            String p = u.getPath() == null || u.getPath().equals("/") ? "index.html" : u.getPath().substring(1);
            String type = p.endsWith(".html") ? "text/html" : p.endsWith(".css") ? "text/css" : p.endsWith(".js") ? "text/javascript" : "application/octet-stream";
            try { return new WebResourceResponse(type, "utf-8", getAssets().open(p)); }
            catch (IOException e) { return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0])); }
        }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (ours(r.getUrl())) return false;
            outside(r.getUrl());
            return true;
        }

        @Override public void onPageFinished(WebView v, String url) {
            loaded = true;
            if (!wantStreaks) return;
            wantStreaks = false;                        // the sheets take a moment to open after the page does
            v.evaluateJavascript("(function f(n) { if (window.nestedStreaks && document.getElementById('wait').hidden) nestedStreaks(); else if (n) setTimeout(f, 100, n - 1); })(80)", null);
        }

        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (!r.isForMainFrame() || isFinishing()) return;
            v.loadUrl("about:blank");
            new AlertDialog.Builder(MainActivity.this).setTitle("Can't reach your server").setMessage(Uri.parse(home()).getHost() + "\n\nCheck that Tailscale is on and the server is running.").setCancelable(false)
                .setPositiveButton("Try again", (d, w) -> v.loadUrl(home())).setNeutralButton("Change address", (d, w) -> { askServer(); }).setNegativeButton("Use this phone only", (d, w) -> go("")).show();
        }
    }

    private void outside(Uri u) {
        if (!"https".equals(u.getScheme()) && !"http".equals(u.getScheme())) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException e) { say("No app can open that link."); }
    }

    /* ---------- opening and saving files ---------- */
    private class Files extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (picked != null) picked.onReceiveValue(null);
            picked = cb;
            try { startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK); }
            catch (ActivityNotFoundException e) { picked = null; say("This phone has no app for opening files."); return false; }
            return true;
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent i) {
        super.onActivityResult(code, result, i);
        Uri u = result == RESULT_OK && i != null ? i.getData() : null;
        if (code == PICK && picked != null) { picked.onReceiveValue(u == null ? null : new Uri[] { u }); picked = null; }
        if (code == SAVE && saving != null) {
            if (u != null) try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(saving); say("Saved"); } catch (IOException | NullPointerException e) { say("That file couldn't be saved."); }
            saving = null;
        }
    }
}
