package io.github.oskarrrrrrrrr.nestedtracker;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.List;

/** The Home Screen widget: each goal, how far along it is, and its streak. */
public class HabitWidget extends AppWidgetProvider {
    static void refresh(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        for (int id : m.getAppWidgetIds(new ComponentName(c, HabitWidget.class))) draw(c, m, id);
    }

    @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) { for (int id : ids) draw(c, m, id); }

    @Override public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle o) { draw(c, m, id); }

    static void draw(Context c, AppWidgetManager m, int id) {
        int high = m.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110);
        m.updateAppWidget(id, views(c, Math.max(1, (high - 16) / 26)));
    }

    static RemoteViews views(Context c, int room) {
        Habits h = Habits.load(c);
        int ink = h.light ? 0xFF000000 : 0xFFFFFFFF, dim = h.light ? 0xFF5C5C5C : 0xFFA3A3A3, done = h.light ? 0xFF146C2E : 0xFFA6E3B8;
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        v.removeAllViews(android.R.id.background);
        v.setInt(android.R.id.background, "setBackgroundColor", h.light ? 0xFFFFFFFF : 0xFF000000);
        List<Habits.Habit> show = h.list;
        if (show.size() > room) {                       // not enough room: what's still open comes first
            show = new ArrayList<>();
            for (Habits.Habit x : h.list) if (!x.met) show.add(x);
            for (Habits.Habit x : h.list) if (x.met) show.add(x);
            show = show.subList(0, room);
        }
        for (Habits.Habit x : show) {
            RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.widget_row);
            r.setTextViewText(R.id.name, x.name);
            r.setTextViewText(R.id.count, x.count + "/" + x.times);
            r.setTextViewText(R.id.streak, x.streak + x.unit.substring(0, 1));
            r.setContentDescription(R.id.streak, x.streak + " " + x.unit + " in a row");
            r.setTextColor(R.id.name, x.met ? dim : ink);
            r.setTextColor(R.id.count, x.met ? done : ink);
            r.setTextColor(R.id.streak, dim);
            v.addView(android.R.id.background, r);
        }
        if (show.isEmpty()) {
            RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.widget_row);
            r.setTextViewText(R.id.name, "No streaks tracked yet");
            r.setTextColor(R.id.name, dim);
            v.addView(android.R.id.background, r);
        }
        v.setOnClickPendingIntent(android.R.id.background, open(c));
        return v;
    }

    /** Opens the app on its Streaks page */
    static PendingIntent open(Context c) {
        Intent i = new Intent(c, MainActivity.class).setAction("streaks").setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, 1, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
