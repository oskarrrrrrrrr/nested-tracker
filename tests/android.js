/* Runs the test build on a connected phone or emulator: node tests/android.js */
const { execSync } = require('child_process'), fs = require('fs'), path = require('path'), { _android } = require('playwright');
const APK = path.join(__dirname, '../android/app/build/outputs/apk/debug/app-debug.apk'), PKG = 'io.github.oskarrrrrrrrr.nestedtracker.debug', ACT = PKG + '/io.github.oskarrrrrrrrr.nestedtracker.MainActivity';
const adb = c => execSync('adb ' + c, { maxBuffer: 5e7 }), sh = c => adb(`shell "${c}"`).toString().trim(), nap = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const eq = (n, a, w) => { const ok = JSON.stringify(a) === JSON.stringify(w); if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : JSON.stringify(a) + ' wanted ' + JSON.stringify(w)); };
const until = async (fn, ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms; await nap(300)) try { const v = await fn(); if (v) return v; } catch (e) {} return null; };
const shot = n => fs.writeFileSync(`shots/${n}.png`, adb('exec-out screencap -p')), prefs = () => sh(`run-as ${PKG} cat shared_prefs/app.xml`).replace(/&quot;/g, '"');
(async () => {
  fs.mkdirSync('shots', { recursive: true }); adb(`install -r "${APK}"`); adb('root'); await nap(3000); adb('wait-for-device'); sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); sh('logcat -c');
  let top = 0, scale = 1; const tap = async l => { const b = await until(async () => { await l.scrollIntoViewIfNeeded({ timeout: 3000 }); await nap(250); return l.boundingBox({ timeout: 3000 }); });     // the grid may redraw while it scrolls
    sh(`input tap ${Math.round((b.x + b.width / 2) * scale)} ${Math.round(top + (b.y + b.height / 2) * scale)}`); await nap(350); };     // real taps, through Android
  const [phone] = await _android.devices(); phone.setDefaultTimeout(60000);
  const open = async a => { sh(`am start -W ${a ? '-a ' + a : ''} -n ${ACT}`); const p = await (await phone.webView({ pkg: PKG })).page(); await p.locator('#gb td[data-r="0"][data-c="0"]').waitFor(); await nap(500); scale = await p.evaluate(() => devicePixelRatio); top = await until(() => { sh('uiautomator dump /sdcard/ui.xml'); return /class=.android\.webkit\.WebView.[^>]*?bounds=.\[\d+,(\d+)\]/.exec(sh('cat /sdcard/ui.xml'))[1]; }, 40000); if (top === null) throw new Error('the screen layout never arrived'); top = +top; return p; };
  let p = await open(); const cell = (r, c) => p.locator(`#gb td[data-r="${r}"][data-c="${c}"]`), h1 = () => p.locator('h1').innerText();
  eq('opens at Home', [await h1(), await cell(0, 0).innerText()], ['Home', 'Gym']); shot('1-home');
  // track a streak in Gym
  await tap(cell(0, 0)); await tap(cell(0, 0)); await until(async () => await h1() === 'Gym'); eq('opens a sheet', await h1(), 'Gym'); shot('2-gym');
  await tap(p.locator('#burger')); await tap(p.locator('#dlg button[value=strk]')); await tap(p.locator('#st')); shot('3-streak'); sh('input keyevent 4'); await until(async () => !(await p.locator('#dlg').isVisible())); eq('Back closes the pop-up', [await p.locator('#dlg').isVisible(), await h1()], [false, 'Gym']);
  eq('the phone gets the goal', !!(await until(() => /"habits":\[\{"name":"[^"]+","count"/.test(prefs()))), true);
  // reminder
  await tap(p.locator('#burger')); await tap(p.locator('#dlg button[value=settings]')); const row = p.locator('#gb tr', { hasText: 'reminder' }).locator('td[data-c="1"]'); await row.scrollIntoViewIfNeeded(); await tap(row); await tap(row); await p.locator('#ed').waitFor(); await p.locator('#ed').fill('11:59pm'); await p.keyboard.press('Enter');
  eq('reminder saved', !!(await until(() => prefs().includes('"reminder":"23:59"'))), true); eq('alarm set', sh('dumpsys alarm').includes(PKG), true);
  sh(`am broadcast -a remind -n ${PKG}/io.github.oskarrrrrrrrr.nestedtracker.Reminder`); eq('notification', !!(await until(() => /still open/.test(sh('dumpsys notification --noredact')))), true); sh('cmd statusbar expand-notifications'); await nap(1500); shot('4-reminder'); sh('cmd statusbar collapse');
  // Back leads out, one step at a time
  await nap(800); for (let i = 0; i < 4 && await h1() !== 'Home'; i++) { sh('input keyevent 4'); await nap(700); } eq('Back reaches Home', await h1(), 'Home'); sh('input keyevent 4'); eq('then leaves the app', !!(await until(() => !/topResumedActivity=.*nestedtracker/.test(sh('dumpsys activity activities')))), true);
  // everything is still there after a restart, and the widget's tap opens Streaks
  await nap(1500); sh(`am force-stop ${PKG}`); await nap(1000); p = await open('streaks'); eq('opens on Streaks', !!(await until(async () => await h1() === 'Streaks')), true); eq('goal kept', (await cell(0, 0).innerText()).startsWith('Gym'), true); await nap(500); shot('5-streaks'); await tap(p.locator('#peek [data-graph=new]')); eq('graph preview', !!(await until(() => p.locator('#gr-r svg').count())), true); shot('5b-graph'); await tap(p.locator('#dlg button[value=save]')); eq('graph saved', !!(await until(() => p.locator('#peek .graph svg').count())), true);
  sh(`am force-stop ${PKG}`); sh(`am start -W -a widget -n ${ACT}`); await nap(1500); shot('6-widget');
  eq('no crashes', sh('logcat -d -b crash').includes(PKG), false); await phone.close(); console.log(bad ? bad + ' problems' : 'phone checks passed'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL', e.message); try { shot('error'); console.log(sh('logcat -d -b crash').slice(-3000)); } catch (x) {} process.exit(1); });
