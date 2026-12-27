/* Runs the test build on a connected phone or emulator: node tests/android.js */
const { execSync } = require('child_process'), fs = require('fs'), path = require('path'), { _android } = require('playwright');
const APK = path.join(__dirname, '../android/app/build/outputs/apk/debug/app-debug.apk'), PKG = 'io.github.oskarrrrrrrrr.nestedtracker.debug', ACT = PKG + '/io.github.oskarrrrrrrrr.nestedtracker.MainActivity';
const adb = c => execSync('adb ' + c, { maxBuffer: 5e7 }), sh = c => adb(`shell "${c}"`).toString().trim(), nap = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const eq = (n, a, w) => { const ok = JSON.stringify(a) === JSON.stringify(w); if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : JSON.stringify(a) + ' wanted ' + JSON.stringify(w)); };
const until = async (fn, ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms; await nap(300)) try { const v = await fn(); if (v) return v; } catch (e) {} return null; };
const shot = n => fs.writeFileSync(`shots/${n}.png`, adb('exec-out screencap -p')), prefs = () => sh(`run-as ${PKG} cat shared_prefs/app.xml`).replace(/&quot;/g, '"');
(async () => {
  fs.mkdirSync('shots', { recursive: true }); adb(`install -r "${APK}"`); adb('root'); await nap(3000); adb('wait-for-device'); sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); sh('logcat -c');
  const [phone] = await _android.devices(); phone.setDefaultTimeout(60000);
  const open = async a => { sh(`am start -W ${a ? '-a ' + a : ''} -n ${ACT}`); const p = await (await phone.webView({ pkg: PKG })).page(); await p.locator('#gb td[data-r="0"][data-c="0"]').waitFor(); return p; };
  let p = await open(); const cell = (r, c) => p.locator(`#gb td[data-r="${r}"][data-c="${c}"]`), h1 = () => p.locator('h1').innerText();
  eq('opens at Home', [await h1(), await cell(0, 0).innerText()], ['Home', 'Gym']); shot('1-home');
  // track a streak in Gym
  await cell(0, 0).tap(); await cell(0, 0).tap(); await until(async () => await h1() === 'Gym'); eq('opens a sheet', await h1(), 'Gym'); shot('2-gym');
  await p.locator('#burger').tap(); await p.locator('#dlg button[value=strk]').tap(); await p.locator('#st').tap(); shot('3-streak'); sh('input keyevent 4'); await until(async () => !(await p.locator('#dlg').isVisible())); eq('Back closes the pop-up', [await p.locator('#dlg').isVisible(), await h1()], [false, 'Gym']);
  eq('the phone gets the goal', !!(await until(() => /"habits":\[\{"name":"[^"]+","count"/.test(prefs()))), true);
  // reminder
  await p.locator('#burger').tap(); await p.locator('#dlg button[value=settings]').tap(); const row = p.locator('#gb tr', { hasText: 'reminder' }).locator('td[data-c="1"]'); await row.scrollIntoViewIfNeeded(); await row.tap(); await row.tap(); await p.locator('#ed').waitFor(); await p.locator('#ed').fill('11:59pm'); await p.keyboard.press('Enter');
  eq('reminder saved', !!(await until(() => prefs().includes('"reminder":"23:59"'))), true); eq('alarm set', sh('dumpsys alarm').includes(PKG), true);
  sh(`am broadcast -a remind -n ${PKG}/io.github.oskarrrrrrrrr.nestedtracker.Reminder`); eq('notification', !!(await until(() => /still open/.test(sh('dumpsys notification --noredact')))), true); sh('cmd statusbar expand-notifications'); await nap(1500); shot('4-reminder'); sh('cmd statusbar collapse');
  // Back leads out, one step at a time
  await nap(800); for (let i = 0; i < 4 && await h1() !== 'Home'; i++) { sh('input keyevent 4'); await nap(700); } eq('Back reaches Home', await h1(), 'Home'); sh('input keyevent 4'); eq('then leaves the app', !!(await until(() => !/topResumedActivity=.*nestedtracker/.test(sh('dumpsys activity activities')))), true);
  // everything is still there after a restart, and the widget's tap opens Streaks
  await nap(1500); sh(`am force-stop ${PKG}`); await nap(1000); p = await open('streaks'); eq('opens on Streaks', !!(await until(async () => await h1() === 'Streaks')), true); eq('goal kept', (await cell(0, 0).innerText()).startsWith('Gym'), true); await cell(0, 0).tap(); await nap(500); shot('5-streaks');
  sh(`am force-stop ${PKG}`); sh(`am start -W -a widget -n ${ACT}`); await nap(1500); shot('6-widget');
  eq('no crashes', sh('logcat -d -b crash').includes(PKG), false); await phone.close(); console.log(bad ? bad + ' problems' : 'phone checks passed'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL', e.message); try { shot('error'); console.log(sh('logcat -d -b crash').slice(-3000)); } catch (x) {} process.exit(1); });
