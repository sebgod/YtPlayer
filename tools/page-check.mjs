// Drives yt-tweaks.js in a headless Edge (throwaway profile, YtPlayer's narrow width) through the
// flows the host relies on, with a stub in place of the WebView2 host bridge.
// Usage: node tools/page-check.mjs [yt-tweaks.js] [profile dir]   (Windows: needs Edge; Node 22+)
// Defaults: the script in src/, and a fresh profile in the temp folder. Exits 1 on any FAIL.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tweaksPath = process.argv[2] ?? join(here, '..', 'src', 'YtPlayer', 'Scripts', 'yt-tweaks.js');
const profileDir = process.argv[3] ?? mkdtempSync(join(tmpdir(), 'ytplayer-page-check-'));
const port = 9333;
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const proc = spawn(edge, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
  '--window-size=556,460', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-first-run',
  '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0',
  'about:blank'], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));

// The browser goes when the check does, however it ends. Killing the process spawned above is not enough: Edge can
// hand over to another process of its own and exit (it does after it has updated itself), and the browser then
// stayed up with a YouTube page playing in it, long after the check (one was found 13 processes strong). So at
// the end the browser is asked to close over its own protocol, and on every way out, a failed check or an
// exception included, whatever still runs on the check's profile is stopped.
const stopBrowser = () => {
  proc.kill();
  if (process.platform === 'win32')
    spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${profileDir.replaceAll("'", "''")}') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
      { stdio: 'ignore', timeout: 60000 });
};
process.on('exit', stopBrowser);
const closeBrowser = async () => {
  const version = `http://127.0.0.1:${port}/json/version`;
  try {
    const { webSocketDebuggerUrl } = await (await fetch(version, { signal: AbortSignal.timeout(2000) })).json();
    const browser = new WebSocket(webSocketDebuggerUrl);
    await Promise.race([new Promise(r => browser.addEventListener('open', r, { once: true })), sleep(2000)]);
    browser.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  } catch { /* gone already, or not answering: stopBrowser has it */ }
  // Up to five seconds for it to go: its port stops answering.
  for (let i = 0; i < 25; i++) {
    try { await fetch(version, { signal: AbortSignal.timeout(500) }); } catch { return; }
    await sleep(200);
  }
};
// A check that hangs (a protocol call YouTube's page never answers) ends too: one ran for half an hour.
const watchdog = setTimeout(() => {
  console.log('FAIL the check did not finish in 15 minutes');
  process.exit(1);
}, 15 * 60 * 1000);

let target;
for (let i = 0; i < 50 && !target; i++) {
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); }
  catch { await sleep(200); }
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let nextId = 1; const pending = new Map(); const waiters = [];
ws.addEventListener('message', ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  // A dialog (YouTube's "leave the page?") stops the page, and every call to it would wait for ever: accepted, and said.
  else if (msg.method === 'Page.javascriptDialogOpening') {
    console.log(`.... a dialog, accepted: ${msg.params.type} ${JSON.stringify(msg.params.message)}`);
    send('Page.handleJavaScriptDialog', { accept: true });
  }
  else if (msg.method) for (const w of [...waiters]) if (w.method === msg.method) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); }
});
// A call the page never answers ends the check, saying which, rather than hold it until the deadline.
const send = (method, params = {}) => new Promise(r => {
  const id = nextId++;
  const unanswered = setTimeout(() => {
    console.log(`FAIL no answer in 90 s to ${method} ${JSON.stringify(params).slice(0, 200)}`);
    process.exit(1);
  }, 90000);
  pending.set(id, msg => { clearTimeout(unanswered); r(msg); });
  ws.send(JSON.stringify({ id, method, params }));
});
const waitFor = (method, ms = 20000) => Promise.race([new Promise(resolve => waiters.push({ method, resolve })), sleep(ms)]);
const evaluate = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
const key = async (type, k, code, vk, modifiers = 0, text) =>
  send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) });
const press = async (k, code, vk, modifiers = 0, text) => { await key(text ? 'keyDown' : 'rawKeyDown', k, code, vk, modifiers, text); await key('keyUp', k, code, vk, modifiers); };

let failures = 0;
const check = (name, ok, detail) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`); };
const state = () => evaluate(`JSON.stringify({ path: location.pathname, compact: document.documentElement.classList.contains('ytpip-compact'),
  focusedSearch: document.activeElement === document.querySelector('input[name="search_query"]'),
  posted: window.__posted, mini: (() => { const m = document.querySelector('ytd-miniplayer'); return m ? getComputedStyle(m).display : null; })(),
  miniSelectors: ['ytd-app[miniplayer-is-active]', 'ytd-miniplayer #movie_player', 'ytd-miniplayer video'].filter(s => document.querySelector(s)),
  video: (() => { const v = document.querySelector('ytd-miniplayer video') || document.querySelector('#movie_player video'); return v ? { paused: v.paused, t: Math.round(v.currentTime) } : null; })() })`).then(JSON.parse);

await send('Page.enable');
await send('Runtime.enable');
const stub = `window.__posted = []; window.__hostListeners = [];
  window.chrome = window.chrome || {};
  window.chrome.webview = { postMessage: m => { window.__posted.push(m); if ('media' in m) window.__media = m.media; if ('tips' in m) window.__tips = m.tips; },
    addEventListener: (t, f) => window.__hostListeners.push(f) };
  window.__host = d => window.__hostListeners.forEach(f => f({ data: d }));`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: stub });
await send('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(tweaksPath, 'utf8') });

// 1. Home with compact on: the page shows as usual.
send('Page.navigate', { url: 'https://www.youtube.com/' });
await waitFor('Page.loadEventFired'); await sleep(3000);
await evaluate(`window.__host({ compact: true })`); await sleep(300);
let s = await state();
check('home: compact on but not applied', s.path === '/' && !s.compact, { path: s.path, compact: s.compact });
check('home: answers the compact state with showing:false', s.posted.some(m => m.showing === false), s.posted);
// F off a video's page: YouTube's fullscreen has nothing to fill, and the page says what would (the strip's
// fullscreen button is F too).
await press('f', 'KeyF', 70); await sleep(300);
const hint = await evaluate(`(() => { const t = document.getElementById('ytpip-toast'); return t?.classList.contains('ytpip-toast-on') ? t.textContent : null; })()`);
check('home: F says to open a video to watch it fullscreen', hint === 'Open a video to watch it fullscreen', hint);

// 2. Ctrl+F opens YouTube's search box (narrow width: through its search button).
await press('f', 'KeyF', 70, 2); await sleep(800);
s = await state();
check('home: Ctrl+F focuses the search box', s.focusedSearch);

// 3. A search, then a result plays compact.
await send('Input.insertText', { text: 'depeche mode ghosts again' });
await press('Enter', 'Enter', 13, 0, '\r'); await sleep(5000);
s = await state();
check('search: results page', s.path === '/results', s.path);
const clicked = await evaluate(`(() => { const a = document.querySelector('ytd-video-renderer a#thumbnail[href^="/watch"]'); if (!a) return null; a.click(); return a.getAttribute('href'); })()`);
await sleep(6000);
s = await state();
check('result: opens its watch page', s.path === '/watch', { clicked, path: s.path });
check('result: compact applies on the watch page', s.compact);
check('result: reports showing:true', s.posted.some(m => m.showing === true), s.posted);
check('result: video plays', s.video && !s.video.paused, s.video);
// Compact's player is over the whole page: the watch page's title row and related videos stay under it,
// whatever stacking contexts YouTube puts around the player (its view-transition names, November 2026).
// At the narrow width the page's two columns are one and nothing lands under the player there, so this
// looks at a wide window too, the size a maximised player has, where they did draw over it.
const coveredAt = async (width, height) => {
  if (width) { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(2000); }
  const out = await evaluate(`(() => { const out = [];
    for (let y = 0.05; y < 1; y += 0.1) for (let x = 0.05; x < 1; x += 0.1) {
      const e = document.elementFromPoint(innerWidth * x, innerHeight * y);
      if (e && !e.closest('#movie_player')) out.push(Math.round(innerWidth * x) + ',' + Math.round(innerHeight * y) + ' ' + e.tagName.toLowerCase() + (e.id ? '#' + e.id : ''));
    } return out; })()`);
  if (width) { await send('Emulation.clearDeviceMetricsOverride'); await sleep(2000); }
  return out;
};
for (const [width, height] of [[0, 0], [1440, 855]]) {
  const covered = await coveredAt(width, height);
  check(`result: nothing of the page draws over the compact player${width ? ` (${width}x${height})` : ''}`, covered.length === 0, covered.slice(0, 8));
}

// 3-. A real ad, when YouTube serves one (it comes when it likes): do what the host does with each Skip
// the page reports, a trusted click there, and check that ad ends (the player leaves the ad, or the next
// ad in the break starts). It has to be over before the checks below anyway: during an ad the video's
// time stands still, and the stand-in ad would be taken for this one.
const adMark = () => evaluate(`(() => { const p = document.querySelector('#movie_player'); const v = p?.querySelector('video');
  return { ad: !!p?.classList.contains('ad-showing'), src: v?.src ?? '', t: v?.currentTime ?? 0 }; })()`);
if ((await adMark()).ad) {
  console.log('.... a real ad: clicking each Skip the page reports, as the host does');
  const until = Date.now() + 120000;
  let seen = 0, clicks = 0, skipped = 0, sawSkipish = null;
  for (let mark = await adMark(); mark.ad && Date.now() < until; mark = await adMark()) {
    sawSkipish = (await evaluate(`(() => { const found = [...document.querySelectorAll('#movie_player [class*="skip"]')].map(e => {
      const r = e.getBoundingClientRect(); return e.tagName.toLowerCase() + '.' + e.className + ' ' + Math.round(r.width) + 'x' + Math.round(r.height); });
      return found.length ? found : null; })()`)) ?? sawSkipish;
    const posted = await evaluate(`window.__posted`);
    const skipAt = posted.slice(seen).filter(m => m.skipAt).pop()?.skipAt;
    seen = posted.length;
    if (!skipAt) { await sleep(500); continue; }
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, x: skipAt.x, y: skipAt.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
    clicks++;
    await sleep(3000);
    const after = await adMark();
    if (!after.ad || after.src !== mark.src || after.t < mark.t) skipped++;
    else console.log('.... the click did not end that ad  ' + JSON.stringify({ skipAt, before: mark, after }));
  }
  const over = !(await adMark()).ad;
  check('a real ad: it ends', over);
  if (clicks) check('a real ad: each trusted click on the Skip the page reported ended its ad', skipped === clicks, { clicks, skipped });
  else console.log('.... the ad played out with no Skip reported (one that cannot be skipped?)  ' + JSON.stringify({ skipish: sawSkipish }));
  await evaluate(`window.__posted.length = 0`);
}

// 3a. Play state for the strip's button: the page reports it, and the host's toggle pauses the player.
check('result: reports playing:true', s.posted.some(m => m.playing === true), s.posted.filter(m => 'playing' in m));
await evaluate(`window.__posted.length = 0; window.__host({ togglePlay: true })`); await sleep(500);
s = await state();
check('togglePlay pauses the player and reports playing:false', s.video?.paused === true && s.posted.some(m => m.playing === false), { video: s.video, posted: s.posted });
await evaluate(`window.__posted.length = 0; window.__host({ togglePlay: true })`); await sleep(800);
s = await state();
check('togglePlay again resumes it', s.video?.paused === false && s.posted.some(m => m.playing === true), { video: s.video, posted: s.posted });

// 3a'. The strip's fullscreen button: the host presses F in the page through the DevTools protocol, YouTube's own key,
// as the host does it (a key down and up with no text). Since Edge 157 the page must be the focused one, or it is
// refused fullscreen, so the host gives the page the keyboard first (Page.bringToFront stands in for that here). In
// the window the host also waits for the mouse button to come up: pressed while it is down on the strip, fullscreen is
// refused. This check has no mouse to hold, so a change there needs a press in the window.
const fullscreenElement = () => evaluate(`document.fullscreenElement?.tagName ?? null`);
await send('Page.bringToFront'); await sleep(300);
await press('f', 'KeyF', 70);
await sleep(1500);
const full = await fullscreenElement();
check("fullscreen: the strip's button puts the page fullscreen", full !== null, full);
await evaluate(`document.exitFullscreen().then(() => true, () => false)`); await sleep(1000);
const left = await fullscreenElement();
check('fullscreen: and it leaves', full !== null && left === null, { full, left });
// The host resizes the window within WebView2's fullscreen event, so the page grows while it is still switching.
// YouTube can measure the player in that instant and keep its tiny controls (a 100px bar) on the whole screen;
// the page has YouTube measure it again. Here the viewport grows as the button is clicked, which gave that every
// time. Then the player's width is its own again (the nudge leaves no style behind).
const controlsFit = () => evaluate(`(() => { const p = document.querySelector('#movie_player'); return { tiny: p.classList.contains('ytp-tiny-mode'),
  bar: Math.round(p.querySelector('.ytp-chrome-bottom').getBoundingClientRect().width), player: Math.round(p.getBoundingClientRect().width), inline: p.style.width }; })()`);
await send('Runtime.evaluate', { expression: `document.querySelector('#movie_player .ytp-fullscreen-button').click()`, userGesture: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await sleep(2500);
const fit = await controlsFit();
check('fullscreen: as the window grows, the controls span the player', !fit.tiny && fit.bar > fit.player - 60 && fit.inline === '', fit);
await evaluate(`document.exitFullscreen().then(() => true, () => false)`);
await send('Emulation.clearDeviceMetricsOverride'); await sleep(1500);

// 3b. The window's media controls (Windows' media flyout, the media keys): the page gives the host the player's
// video as the track, and the host's presses come back to YouTube's handlers. YouTube's hover previews set the media
// session's metadata too (seen on a results page), so a stand-in for one checks that the track stays the player's.
const media = await evaluate(`({ sent: window.__media ?? null, title: document.getElementById('movie_player')?.getVideoData?.().title ?? null })`);
check("media: the page reports the player's video", !!media.sent?.title && media.sent.title === media.title, media);
check('media: with its picture, as JPEG', /^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/hqdefault\.jpg$/.test(media.sent?.artwork ?? ''), media.sent);
check('media: previous and next always offered, as the strip has them', media.sent?.previous === true && media.sent?.next === true, media.sent);
await evaluate(`navigator.mediaSession.metadata = new MediaMetadata({ title: 'A hover preview', artist: 'Someone else' })`); await sleep(200);
const afterPreview = await evaluate(`window.__media?.title ?? null`);
check("media: a hover preview's metadata does not replace the track", afterPreview === media.sent?.title, { afterPreview, track: media.sent?.title });
await evaluate(`window.__posted.length = 0; window.__host({ mediaAction: 'pause' })`); await sleep(600);
s = await state();
check("media: the host's pause pauses the player", s.video?.paused === true && s.posted.some(m => m.playing === false), { video: s.video, posted: s.posted });
await evaluate(`window.__posted.length = 0; window.__host({ mediaAction: 'play' })`); await sleep(800);
s = await state();
check("media: the host's play resumes it", s.video?.paused === false && s.posted.some(m => m.playing === true), { video: s.video, posted: s.posted });

// The strip's previous button, and Windows' previous: with no previous video (a search result opens as the first of a
// mix, where YouTube's own previous does nothing), the video starts over.
const playlistIndex = `document.getElementById('movie_player')?.getPlaylistIndex?.() ?? -1`;
const currentId = `new URLSearchParams(location.search).get('v')`;
if (!(await evaluate(playlistIndex) > 0)) {
  const id = await evaluate(currentId);
  for (const [how, message] of [['the strip\'s previous', { previous: true }], ["Windows' previous", { mediaAction: 'previoustrack' }]]) {
    await evaluate(`document.querySelector('#movie_player video').currentTime = 40`); await sleep(1500);
    await evaluate(`window.__host(${JSON.stringify(message)})`); await sleep(1000);
    s = await state();
    check(`previous: with none, ${how} starts the video over`, s.video && s.video.t < 5 && await evaluate(currentId) === id, { video: s.video, id });
  }
} else console.log('.... previous: YouTube offers a previous video here; starting over is not checked');

// And Ctrl+P plays and pauses from anywhere in the window, the search box included, instead of printing.
await evaluate(`window.__posted.length = 0`);
await press('p', 'KeyP', 80, 2); await sleep(500);
s = await state();
check('Ctrl+P pauses the player and says so', s.video?.paused === true && await evaluate(`document.getElementById('ytpip-toast')?.textContent === 'Paused'`), s.video);
await press('f', 'KeyF', 70, 2); await sleep(800); // into the search box as a viewer gets there
await press('p', 'KeyP', 80, 2); await sleep(800);
s = await state();
check('Ctrl+P in the search box resumes it', s.video?.paused === false && s.focusedSearch, { video: s.video, focusedSearch: s.focusedSearch });
await press('Escape', 'Escape', 27); await sleep(500);

// Ctrl+Up asks the host to fold the window to its strip, Ctrl+Down to unfold it.
await evaluate(`window.__posted.length = 0`);
await press('ArrowUp', 'ArrowUp', 38, 2); await sleep(200);
await press('ArrowDown', 'ArrowDown', 40, 2); await sleep(300);
s = await state();
check('Ctrl+Up and Ctrl+Down ask the host to fold and unfold', s.posted.some(m => m.collapse === true) && s.posted.some(m => m.collapse === false), s.posted);

// Ctrl+H asks the host to hide the window (the host hides it; Win+/ brings it back).
await evaluate(`window.__posted.length = 0`);
await press('h', 'KeyH', 72, 2); await sleep(300);
s = await state();
check('Ctrl+H asks the host to hide the window', s.posted.some(m => m.hide === true), s.posted);

// 3b. Ctrl+C with nothing selected copies the video's link; Ctrl+Shift+C, the link at the current time.
const videoId = await evaluate(`new URLSearchParams(location.search).get('v')`);
await evaluate(`window.getSelection().removeAllRanges(); window.__posted.length = 0`);
await press('c', 'KeyC', 67, 2); await sleep(300);
s = await state();
check('Ctrl+C copies the video link', s.posted.some(m => m.copy === `https://youtu.be/${videoId}`), s.posted);
check('Ctrl+C shows the notice', await evaluate(`document.getElementById('ytpip-toast')?.classList.contains('ytpip-toast-on') === true`));
// The link drops a time of 0, so let the video get going first.
for (let i = 0; i < 20 && !(await evaluate(`(document.querySelector('#movie_player video')?.currentTime ?? 0) >= 1`)); i++) await sleep(250);
await evaluate(`window.__posted.length = 0`);
await press('C', 'KeyC', 67, 2 | 8); await sleep(300);
s = await state();
check('Ctrl+Shift+C copies the link at the current time', s.posted.some(m => typeof m.copy === 'string' && m.copy.startsWith(`https://youtu.be/${videoId}?t=`) && /[?]t=[1-9][0-9]*$/.test(m.copy)), s.posted);
await evaluate(`window.__posted.length = 0; (() => { const t = document.createElement('p'); t.id = 'check-selection'; t.textContent = 'some text to copy'; t.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:#fff;color:#000'; document.body.appendChild(t); const r = document.createRange(); r.selectNodeContents(t); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); })()`);
await press('c', 'KeyC', 67, 2); await sleep(300);
s = await state();
check('Ctrl+C with a selection stays a copy', !s.posted.some(m => m.copy), s.posted);
await evaluate(`window.getSelection().removeAllRanges(); document.getElementById('check-selection')?.remove()`);

// 3c. An ad's Skip button: the page reports where it is, for the host to click (a trusted click; the
// page's own would be ignored). A stand-in button during a stand-in ad, as real ads come when they like.
// First the buttons YouTube has in the page but not on screen, which a click would miss: one with no
// width at x 0 (as a real ad had), a transparent one, and one under something else.
await evaluate(`window.__posted.length = 0; (() => { document.getElementById('movie_player').classList.add('ad-showing');
  const add = (id, css) => { const b = document.createElement('button'); b.className = 'ytp-skip-ad-button check-skip'; b.id = id;
    b.textContent = 'Skip'; b.style.cssText = 'position:fixed;z-index:2147483646;' + css; document.body.appendChild(b); return b; };
  add('check-skip-empty', 'left:0;bottom:40px;width:0;height:36px;padding:0;border:0;overflow:hidden');
  add('check-skip-clear', 'left:120px;bottom:60px;width:90px;height:36px;opacity:0');
  add('check-skip-under', 'left:240px;bottom:60px;width:90px;height:36px');
  const cover = document.createElement('div'); cover.className = 'check-skip';
  cover.style.cssText = 'position:fixed;left:230px;bottom:50px;width:110px;height:56px;z-index:2147483647;background:#222';
  document.body.appendChild(cover); })()`);
await sleep(1200);
s = await state();
check("an ad: a Skip button that is not shown is not reported", !s.posted.some(m => m.skipAt), s.posted);
check('an ad: the page reports its start', s.posted.some(m => m.ad === true), s.posted);
await evaluate(`(() => { const b = document.createElement('button'); b.className = 'ytp-skip-ad-button check-skip'; b.id = 'check-skip'; b.textContent = 'Skip';
  b.style.cssText = 'position:fixed;right:20px;bottom:60px;width:90px;height:36px;z-index:2147483647';
  document.body.appendChild(b); })()`);
await sleep(1200);
s = await state();
const skipAt = s.posted.find(m => m.skipAt)?.skipAt;
const skipBox = await evaluate(`(() => { const r = document.getElementById('check-skip').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
check("an ad's Skip button: the page reports its centre", !!skipAt && Math.abs(skipAt.x - skipBox.x) < 1 && Math.abs(skipAt.y - skipBox.y) < 1, { posted: s.posted, skipBox });
await evaluate(`window.__posted.length = 0; document.getElementById('movie_player').classList.remove('ad-showing'); document.querySelectorAll('.check-skip').forEach(e => e.remove())`);
await sleep(800);
s = await state();
check('an ad: the page reports its end', s.posted.some(m => m.ad === false), s.posted);

// 4. Ctrl+F in compact lifts it for the search box; Escape puts it back.
await evaluate(`window.__posted.length = 0`);
await press('f', 'KeyF', 70, 2); await sleep(800);
s = await state();
check('watch: Ctrl+F lifts compact and focuses search', !s.compact && s.focusedSearch, { compact: s.compact, focused: s.focusedSearch });
check('watch: Ctrl+F reports showing:false', s.posted.some(m => m.showing === false), s.posted);
await press('Escape', 'Escape', 27); await sleep(500);
s = await state();
check('watch: Escape restores compact', s.compact);
check('watch: Escape reports showing:true', s.posted.at(-1)?.showing === true, s.posted);

// 5. Paste outside a text field goes to the host; inside the search box it does not.
const pasteJs = target => `(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'https://youtu.be/dQw4w9WgXcQ');
  ${target}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`;
await evaluate(`document.activeElement && document.activeElement.blur(); window.__posted.length = 0`);
await evaluate(pasteJs('document.body'));
s = await state();
check('paste outside a text field is forwarded', s.posted.some(m => m.paste === 'https://youtu.be/dQw4w9WgXcQ'), s.posted);
await evaluate(`window.__posted.length = 0; document.querySelector('input[name="search_query"]').focus()`);
await evaluate(pasteJs(`document.querySelector('input[name="search_query"]')`));
s = await state();
check('paste in the search box stays a paste', !s.posted.some(m => m.paste), s.posted);
await evaluate(`document.activeElement.blur()`);

// 6. Leaving the video: YouTube's miniplayer is hidden and the video plays on.
await evaluate(`history.back()`); await sleep(4000);
s = await state();
check('left the video: back on results', s.path === '/results', s.path);
check('left the video: miniplayer hidden', s.mini === 'none', { mini: s.mini, selectors: s.miniSelectors });
check('left the video: it plays on', s.video && !s.video.paused, { video: s.video, selectors: s.miniSelectors });

// 7. Compact turned on again away from the video brings it back.
await evaluate(`window.__host({ compact: false })`); await sleep(300);
await evaluate(`window.__host({ compact: true })`); await sleep(4000);
s = await state();
check('compact on with a background video: back to it', s.path === '/watch' && s.compact, { path: s.path, compact: s.compact, video: s.video });

// 8. The strip's next button: the player's own next (here autoplay's or the mix's pick) plays.
const before = await evaluate(`new URLSearchParams(location.search).get('v')`);
await evaluate(`window.__host({ next: true })`); await sleep(5000);
const after = await evaluate(`new URLSearchParams(location.search).get('v')`);
s = await state();
check('next: another video plays', !!after && after !== before && s.video && !s.video.paused, { before, after, video: s.video });

// 9. The queue, YouTube's own: the host's {queue} (the clipboard's link, from Ctrl+Q) adds a video, Ctrl+L lists the
// queue, Escape closes the list, and a click on an entry plays it. With compact off, Ctrl+Q over a related video's
// thumbnail queues that one, and over no video asks the host for the clipboard's.
const queueIds = `JSON.stringify(((document.querySelector('yt-playlist-manager')?.getPlaylistData?.() || {}).contents || []).map(c => c.playlistPanelVideoRenderer?.videoId))`;
await evaluate(`window.__host({ queue: 'jNQXAC9IVRw' })`); await sleep(3500);
let ids = JSON.parse(await evaluate(queueIds));
check('queue: the host\'s {queue} adds the video', ids.includes('jNQXAC9IVRw'), ids);
check('queue: the notice says so', /^Queued: /.test(await evaluate(`document.getElementById('ytpip-toast')?.textContent || ''`)), await evaluate(`document.getElementById('ytpip-toast')?.textContent`));
await press('l', 'KeyL', 76, 2); await sleep(400);
const listed = await evaluate(`JSON.stringify([...document.querySelectorAll('#ytpip-queue .ytpip-q')].map(b => b.textContent))`);
check('queue: Ctrl+L lists it', JSON.parse(listed ?? '[]').length === ids.length && ids.length > 0, listed);
await press('Escape', 'Escape', 27); await sleep(300);
check('queue: Escape closes the list', !(await evaluate(`!!document.getElementById('ytpip-queue')`)));
await press('l', 'KeyL', 76, 2); await sleep(400);
await evaluate(`[...document.querySelectorAll('#ytpip-queue .ytpip-q')].find(b => /zoo/i.test(b.textContent))?.click()`); await sleep(5000);
check('queue: a click on an entry plays it', await evaluate(`new URLSearchParams(location.search).get('v')`) === 'jNQXAC9IVRw', await evaluate('location.search'));
// In the queue there is a previous video, and the strip's previous plays it.
ids = JSON.parse(await evaluate(queueIds));
const queuedBefore = ids[ids.indexOf('jNQXAC9IVRw') - 1];
await evaluate(`window.__host({ previous: true })`); await sleep(5000);
check('previous: in the queue, the entry before plays', !!queuedBefore && await evaluate(currentId) === queuedBefore, { queuedBefore, now: await evaluate(currentId), ids });
// A video already in the queue is not added again, and the notice says where it is.
await evaluate(`window.__host({ queue: 'jNQXAC9IVRw' })`); await sleep(1000);
let again = JSON.parse(await evaluate(queueIds));
check('queue: a video queued again stays once', again.filter(id => id === 'jNQXAC9IVRw').length === 1 && again.length === ids.length, again);
check('queue: the notice says it is there', /^Already in the queue, at \d+ of \d+/.test(await evaluate(`document.getElementById('ytpip-toast')?.textContent || ''`)), await evaluate(`document.getElementById('ytpip-toast')?.textContent`));
// A pasted link (the host's {play}) plays within the page, and the queue stays, with the video in it.
await evaluate(`window.__samePage = true; window.__host({ play: 'https://www.youtube.com/watch?v=L_jWHffIx5E&t=30' })`); await sleep(5000);
again = JSON.parse(await evaluate(queueIds));
check('play: the host\'s {play} plays the video within the page', await evaluate(currentId) === 'L_jWHffIx5E' && await evaluate('window.__samePage === true'), { now: await evaluate(currentId), same: await evaluate('window.__samePage') });
check('play: the queue stays, the video in it', again.includes('jNQXAC9IVRw') && again.includes('L_jWHffIx5E'), again);
check('play: from the link\'s t=', (await evaluate(`Math.round(document.querySelector('#movie_player video')?.currentTime || 0)`)) >= 30);
// A click on a mix's link, with the queue in use, plays its video in the queue rather than replacing the queue.
await evaluate(`(() => { const a = document.createElement('a'); a.href = '/watch?v=fJ9rUzIMcZQ&list=RDfJ9rUzIMcZQ&start_radio=1'; a.textContent = 'mix';
  document.body.appendChild(a); a.click(); a.remove(); })()`); await sleep(5000);
again = JSON.parse(await evaluate(queueIds));
check('queue: a mix\'s link plays its video in the queue', await evaluate(currentId) === 'fJ9rUzIMcZQ' && again.includes('jNQXAC9IVRw') && again.includes('fJ9rUzIMcZQ'), { now: await evaluate(currentId), again });
// A click on a Short opens it as a video within the page, so the queue stays.
await evaluate(`window.__samePage = true; (() => { const a = document.createElement('a'); a.href = '/shorts/kJQP7kiw5Fk'; a.textContent = 'short';
  document.body.appendChild(a); a.click(); a.remove(); })()`); await sleep(5000);
again = JSON.parse(await evaluate(queueIds));
check('shorts: a click on a Short plays it as a video within the page', await evaluate('location.pathname') === '/watch' && await evaluate(currentId) === 'kJQP7kiw5Fk' && await evaluate('window.__samePage === true'), { path: await evaluate('location.pathname'), now: await evaluate(currentId) });
check('shorts: the queue stays', again.includes('jNQXAC9IVRw'), again);
await evaluate(`window.__host({ compact: false })`); await sleep(3000);
const tile = JSON.parse(await evaluate(`(() => {
  const t = [...document.querySelectorAll('yt-lockup-view-model, ytd-compact-video-renderer')].find(e => e.querySelector('a[href*="watch?v="]') && e.getBoundingClientRect().height > 20);
  if (!t) return 'null';
  t.scrollIntoView({ block: 'center' });
  const b = t.getBoundingClientRect(), m = /[?&]v=([A-Za-z0-9_-]{11})/.exec(t.querySelector('a[href*="watch?v="]').getAttribute('href'));
  return m ? JSON.stringify({ x: b.x + b.width / 2, y: b.y + b.height / 2, id: m[1] }) : 'null';
})()`) ?? 'null');
if (tile) {
  await sleep(500);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tile.x, y: tile.y });
  await press('q', 'KeyQ', 81, 2); await sleep(3500);
  ids = JSON.parse(await evaluate(queueIds));
  check('queue: Ctrl+Q over a thumbnail queues that video', ids.includes(tile.id), { tile: tile.id, ids });
} else check('queue: a related video to point at', false);
await evaluate(`window.__posted.length = 0`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 3, y: 3 });
await press('q', 'KeyQ', 81, 2); await sleep(300);
s = await state();
check('queue: Ctrl+Q over no video asks the host for the clipboard\'s', s.posted.some(m => m.queueClipboard === true), s.posted);

// 10. The strip's home button, from a compact video: YouTube's home, within the page, so the video plays on in the
// background, and the window takes its browse size.
await evaluate(`window.__host({ compact: true })`); await sleep(2000);
await evaluate(`window.__posted.length = 0; window.__samePage = true; window.__host({ home: true })`); await sleep(4000);
s = await state();
const samePage = await evaluate(`window.__samePage === true`);
check('home: YouTube\'s home, within the page', s.path === '/' && !s.compact && samePage, { path: s.path, compact: s.compact, samePage });
check('home: the video plays on', s.video && !s.video.paused, { video: s.video, mini: s.mini });
check('home: the window takes its browse size (showing:false)', s.posted.some(m => m.showing === false), s.posted);

// 11. The help panel (the strip's ? and F1): the host's {help} opens it with the version and the keys, the update
// check's answer reaches it while it is open, its link asks the host for the release, Escape closes it, a closed one
// stays closed on news, F1 asks the host for it, and {help} again closes it.
const helpFor = (open, newer, update) => `window.__host({ help: { open: ${open}, version: '0.1.12', newer: ${newer ? `'${newer}'` : 'null'}, update: '${update}', summon: true } })`;
await evaluate(`window.__posted.length = 0; ${helpFor(true, null, 'checking')}`); await sleep(300);
const helpText = await evaluate(`document.getElementById('ytpip-help')?.innerText ?? null`);
check('help: {help} opens the panel with the version and the keys',
  !!helpText && helpText.includes('YtPlayer 0.1.12') && helpText.includes('Ctrl+L') && helpText.includes('Win+/') && /Looking for a newer/.test(helpText), helpText);
await evaluate(helpFor(false, '0.1.13', 'newer')); await sleep(200);
check("help: the update check's answer reaches the open panel",
  /0\.1\.13 is out/.test(await evaluate(`document.querySelector('#ytpip-help .ytpip-help-newer')?.textContent ?? ''`)));
await evaluate(`document.querySelector('#ytpip-help .ytpip-help-newer')?.click()`); await sleep(100);
s = await state();
check('help: its link asks the host for the release', s.posted.some(m => m.openRelease === true), s.posted);
await press('Escape', 'Escape', 27); await sleep(200);
check('help: Escape closes it', !(await evaluate(`!!document.getElementById('ytpip-help')`)));
await evaluate(helpFor(false, null, 'current')); await sleep(200);
check('help: news does not open a closed panel', !(await evaluate(`!!document.getElementById('ytpip-help')`)));
await evaluate(`window.__posted.length = 0`);
await press('F1', 'F1', 112); await sleep(200);
s = await state();
check('help: F1 asks the host for it', s.posted.some(m => m.help === true), s.posted);
await evaluate(helpFor(true, null, 'current')); await sleep(200);
await evaluate(helpFor(true, null, 'current')); await sleep(200);
check('help: {help} again closes it', !(await evaluate(`!!document.getElementById('ytpip-help')`)));

// 12. Self-update keeps the video's pause: the panel's update button says whether it was paused, and back from the
// update the host's {startPaused} pauses the video as it starts.
await send('Page.navigate', { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' });
await waitFor('Page.loadEventFired'); await sleep(6000);
await evaluate(`window.__posted.length = 0; document.querySelector('#movie_player video')?.pause()`); await sleep(300);
await evaluate(helpFor(true, '0.1.99', 'newer').replace('summon: true', 'summon: true, canUpdate: true')); await sleep(300);
await evaluate(`[...document.querySelectorAll('#ytpip-help .ytpip-help-newer')].find(b => /^Update to/.test(b.textContent))?.click()`); await sleep(200);
s = await state();
check("update: the panel's button says what plays and that it is paused",
  s.posted.some(m => m.update === true && m.paused === true && /^https:\/\/youtu\.be\/jNQXAC9IVRw/.test(m.resume ?? '')), s.posted);
await press('Escape', 'Escape', 27);
await evaluate(`window.__host({ togglePlay: true })`); await sleep(1500);
await evaluate(`window.__host({ startPaused: true })`); await sleep(1500);
s = await state();
check('update: {startPaused} pauses the video once it plays', s.video?.paused === true, s.video);
// YouTube plays it again on its own (signed in, at the watch history's time): it stays paused.
await evaluate(`document.querySelector('#movie_player video').play()`); await sleep(1500);
s = await state();
check("update: a play that is YouTube's, not the viewer's, is paused again", s.video?.paused === true, s.video);
await evaluate(`window.__host({ togglePlay: true })`); await sleep(1500);
s = await state();
check("update: the viewer's play (the strip's button) ends the hold", s.video?.paused === false, s.video);

// 12a. Ctrl+S: the video's transcript, which YouTube's own panel fetches (opened by its command, and closed again),
// goes to the host with the video and its lines, a chapter's name among them; the host's answer shows as the notice.
// Away from a video (the results page below) a notice says so, and nothing is sent.
const transcriptPanel = `document.querySelector('ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]')?.getAttribute('visibility') ?? null`;
const notice = `(() => { const t = document.getElementById('ytpip-toast'); return t?.classList.contains('ytpip-toast-on') ? t.textContent : null; })()`;
await evaluate(`window.__posted.length = 0`);
await press('s', 'KeyS', 83, 2);
let transcript = null;
for (let i = 0; i < 60 && !transcript; i++) { await sleep(200); transcript = (await evaluate(`window.__posted`)).find(m => m.transcript)?.transcript ?? null; }
check("transcript: Ctrl+S sends the video's transcript, each line with its time",
  transcript?.id === 'jNQXAC9IVRw' && transcript.lines?.length > 3 && transcript.lines.every(l => Number.isInteger(l.t) && l.t >= 0 && !!(l.text || l.chapter))
    && /elephants/.test(transcript.lines.map(l => l.text ?? '').join(' ')), transcript ?? { panel: await evaluate(transcriptPanel), notice: await evaluate(notice) });
check('transcript: with the title, the channel and the language', transcript?.title === 'Me at the zoo' && transcript?.channel === 'jawed' && !!transcript?.language,
  transcript && { title: transcript.title, channel: transcript.channel, language: transcript.language });
if (transcript && !transcript.lines.some(l => l.chapter)) console.log('.... transcript: YouTube lists no chapters for this video now; their names are not checked');
await sleep(500);
const panelAfter = await evaluate(transcriptPanel);
check("transcript: YouTube's panel is closed again", panelAfter !== null && panelAfter !== 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED', panelAfter);
await evaluate(`window.__host({ transcriptSaved: { folder: 'Downloads', file: 'Me at the zoo [jNQXAC9IVRw].txt' } })`); await sleep(200);
check("transcript: the host's answer is the notice", await evaluate(notice) === 'Transcript saved to Downloads: Me at the zoo [jNQXAC9IVRw].txt', await evaluate(notice));
// The strip's Ctrl+S is the host's {saveTranscript}.
await evaluate(`window.__posted.length = 0; window.__host({ saveTranscript: true })`);
let again12 = false;
for (let i = 0; i < 60 && !again12; i++) { await sleep(200); again12 = (await evaluate(`window.__posted`)).some(m => m.transcript?.id === 'jNQXAC9IVRw'); }
check("transcript: the host's {saveTranscript} sends it too", again12);

// 12b. The strip's tooltips: the host cannot draw under its strip, so the page draws the one that is due at its top,
// under the button ({tip}, x the button's middle from the page's left edge), kept inside the page, and takes it away.
const tipBox = `(() => { const t = document.getElementById('ytpip-tip'); if (!t) return null; const r = t.getBoundingClientRect(); const s = getComputedStyle(t);
  return { text: t.textContent, top: r.top, left: r.left, right: r.right, middle: r.left + r.width / 2, height: r.height, shown: s.display !== 'none' && s.visibility === 'visible' && r.width > 0,
    passes: s.pointerEvents === 'none', last: t === document.documentElement.lastElementChild, page: document.documentElement.clientWidth, dpr: devicePixelRatio }; })()`;
check('tooltips: the document says it can draw them', await evaluate(`window.__tips === true`));
await evaluate(`window.__host({ tip: { text: 'Pause (Ctrl+P)', x: 104 } })`); await sleep(100);
let tipAt = await evaluate(tipBox);
check("tooltips: {tip} draws it at the page's top, under the button",
  tipAt?.text === 'Pause (Ctrl+P)' && tipAt.shown && tipAt.top >= 0 && tipAt.top <= 8 && Math.abs(tipAt.middle - 104 / tipAt.dpr) <= 1, tipAt);
check('tooltips: over everything else, and the pointer goes through it', tipAt?.last === true && tipAt?.passes === true && tipAt?.height < 30, tipAt);
await evaluate(`window.__host({ tip: { text: 'Hide; Win+/ brings it back (Ctrl+H)', x: innerWidth * devicePixelRatio - 3 } })`); await sleep(100);
tipAt = await evaluate(tipBox);
check('tooltips: one near the edge stays inside the page', tipAt?.right <= tipAt?.page - 4 + 0.5 && tipAt?.left >= 4, tipAt);
check('tooltips: there is only ever one', await evaluate(`document.querySelectorAll('#ytpip-tip').length === 1`));
await evaluate(`window.__host({ tip: null })`); await sleep(100);
check('tooltips: {tip: null} takes it away', await evaluate(tipBox) === null);

// 13. Ctrl+Q over a thumbnail YouTube's hover preview covers (a search's results): the preview player is not in the
// tile, and the video under it is still the one queued.
await send('Page.navigate', { url: 'https://www.youtube.com/results?search_query=depeche+mode' });
await waitFor('Page.loadEventFired'); await sleep(6000);
await evaluate(`window.__posted.length = 0`);
await press('s', 'KeyS', 83, 2); await sleep(400);
check('transcript: away from a video, Ctrl+S says to open one', await evaluate(notice) === 'Open a video to save its transcript'
  && !(await evaluate(`window.__posted`)).some(m => m.transcript), await evaluate(notice));
const thumb = JSON.parse(await evaluate(`(() => {
  const t = [...document.querySelectorAll('ytd-video-renderer')].find(e => e.querySelector('a#thumbnail[href*="watch?v="]'));
  if (!t) return 'null';
  const a = t.querySelector('a#thumbnail'); a.scrollIntoView({ block: 'center' });
  const b = a.getBoundingClientRect(), m = /[?&]v=([A-Za-z0-9_-]{11})/.exec(a.getAttribute('href'));
  return m ? JSON.stringify({ x: b.x + b.width / 2, y: b.y + b.height / 2, id: m[1] }) : 'null';
})()`) ?? 'null');
if (thumb) {
  await sleep(500);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: thumb.x, y: thumb.y }); await sleep(3000);
  const covered = await evaluate(`!document.elementFromPoint(${thumb.x}, ${thumb.y}).closest('ytd-video-renderer')`);
  await evaluate(`window.__posted.length = 0`);
  await press('q', 'KeyQ', 81, 2); await sleep(3500);
  s = await state();
  const said = await evaluate(`document.getElementById('ytpip-toast')?.textContent || ''`);
  check('queue: Ctrl+Q over a thumbnail under its hover preview queues that video',
    !s.posted.some(m => m.queueClipboard) && /^Queued/.test(said), { covered, said, posted: s.posted });
} else check('queue: a search result to point at', false);

// 14. A page that is not YouTube's (a sign-in page, anything a link leads to) draws the tooltips too, and nothing else
// of the script runs there; leaving a document says the tooltips go with it.
await evaluate(`window.__tips = undefined`);
send('Page.navigate', { url: 'https://example.com/' });
await waitFor('Page.loadEventFired'); await sleep(1500);
check("tooltips: a page that is not YouTube's says it can draw them", await evaluate(`window.__tips === true`));
await evaluate(`window.__host({ tip: { text: 'Back to the previous page', x: 14 } })`); await sleep(100);
tipAt = await evaluate(tipBox);
check('tooltips: and draws one', tipAt?.text === 'Back to the previous page' && tipAt.shown && tipAt.left >= 4, tipAt);
check('elsewhere: nothing else of the script runs', await evaluate(`!document.getElementById('ytpip-style') && !window.__posted.some(m => 'ready' in m)`));

clearTimeout(watchdog);
ws.close();
await closeBrowser();
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
