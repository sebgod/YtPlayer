# Changelog

What changed in YtPlayer, newest first. A release is a `v*` tag on main, and the version comes from the tag.
What each SdlVulkan.Renderer version brings is in that repo's own CHANGELOG.md.

## 0.1.27 (2026-12-22)

- **The strip's fullscreen button works again.** A press did nothing, while F in the page worked at once. The button
  acted as the mouse button went down, and asked for fullscreen while it was still down on the strip, which then holds
  the mouse; since WebView2 157 that is refused, though the page had the keyboard (the log and a sampler of the
  window's focus showed both, within 20 ms of the press). The button now acts as the mouse button comes up, as a
  Windows button does, and presses F in the page, YouTube's own key, where it sent a gesture of its own before. The
  0.1.24 fix for this was never tried in the window: the page check runs headless, with no mouse to hold.
- **A refused fullscreen says so**, in the page ("Fullscreen was refused: click the video, then press F") and in the
  log, as do the strip's press and the page going fullscreen and leaving it. A press that did nothing left no trace.
- **F off a video's page says to open a video**, as the strip's button did there: YouTube's fullscreen has nothing to
  fill.

## 0.1.26 (2026-12-01)

- **The player holds less on the GPU, and none of it while hidden.** SdlVulkan.Renderer 7.123 (was 7.106; with it
  DIR.Lib 11.103 and SharpAstro.AppShell 1.5, which it needs) lets the SDF atlas page be sized: the strip's glyphs
  fit one 512 page (1 MB) where the default page is 1024 (4 MB). Hidden or minimized, the window now lets go of its
  atlases, vertex ring (8 MB) and swapchain, and builds them back when shown (the renderer's `TrimWhenHidden`). The
  driver's compiled pipelines are kept in `PipelineCache\` beside the settings, so a launch after the first skips
  compiling them. The log's last lines of a run say what the renderer held at the end (`gpu memory:`).

## 0.1.25 (2026-11-20)

- **A strip button no longer takes the player down when there is no page.** Pressed in a window whose web view had
  not come up, Home crashed the player (after an update to 0.1.24, the window grey): the web view refuses a message
  until its view is up, by throwing. Back, play/pause, next, previous, compact, fullscreen, the strip's keys and the
  media keys could have gone the same way. What the host tells the page now waits until the page has been heard
  from, and what the web view still refuses is logged and dropped; Home, with no page to tell, loads YouTube.
- **A window whose page never comes up says so**: after 15 seconds the strip reads "No page came up: close YtPlayer
  and start it again", and the log has a line. A player started within a few seconds of the last one quitting can
  land there: the last one's browser is still closing (for some eight seconds), the new web view joins it, and
  the page then comes up late or, now and then, not at all. That is not fixed here.

## 0.1.24 (2026-11-20)

- **The strip's buttons have tooltips** (#33): rest the pointer on one and it says what the button is, what a press
  does as things are (Play or Pause, Fold up or Unfold, whether stay on top is on, that an update is out), and its
  key. The tooltip opens under its button, over the top of the page, so it covers no other button; the page draws
  it there, as the web view covers everything below the strip. With the window folded, or while a page is still
  loading, it opens beside the button, inside the strip, on one line.
- **The strip's fullscreen button gives the page the keyboard before it asks for fullscreen.** Since Edge and
  WebView2 157 a page that is not the focused one is refused fullscreen, whatever the gesture, and the press left
  the keyboard on the strip: the player asked first and gave the page the keyboard after. The page check failed on
  exactly this.
- **The page check stops its browser however it ends**, and ends: a finished run had left a headless Edge up with a
  YouTube page in it (Edge can hand over to another process of its own, which killing the one that was started does
  not reach), and one run hung for half an hour. It now closes the browser over its own protocol, stops whatever
  still runs on its profile on every way out, accepts a dialog, gives up on a call the page does not answer in 90
  seconds, and on the whole after 15 minutes.

## 0.1.23 (2026-11-20)

- **Ctrl+S saves the video's transcript**, the one YouTube's "Show transcript" lists, as a text file in the Downloads
  folder, named after the video (`Title [id].txt`): the title, the channel, the link and the transcript's language,
  then each line with its time, and a chapter's name where one starts. It is the language YouTube picks; a video
  with no transcript says so, and the key works from the strip too. YouTube's own transcript panel fetches it (the
  page opens it for a moment, under the player in compact, and closes it again): a request of the player's own for it
  is refused.
- **A long notice wraps inside the window**: it broke at half the window's width, whatever room there was.
- **SdlVulkan.Renderer 7.106** (from 7.78), with **DIR.Lib 11.85** and **AppShell 1.3**, their latest, pinned here
  now (the renderer's package asks only for 11.84 and 1.2). No change to the player's code. Of what the renderer
  brings, the player gets: SDL no longer keeps the display awake for an open window (7.80; a playing video still
  does, through the web view), and the strip's hover ends when the pointer leaves the window (7.102). 7.86 can
  suspend a hidden web view (SdlVulkan.Renderer#168), which the player does not use yet.

## 0.1.22 (2026-11-09)

- **The queue stays**: it was gone after opening a link (Ctrl+V, or a video handed over by a later launch), a click
  on a Short, or a click on a mix or a playlist's video, which YouTube puts in the queue's place. A link to a video
  and a Short now play within the page, as a click on a related video does, so YouTube keeps the queue and puts the
  video in it; with the queue in use, a mix's or a playlist's video plays in the queue too. Any other link still
  loads the page, and a Ctrl- or Shift-click on a mix still opens the mix.
- **Ctrl+Q no longer queues a video twice**: YouTube adds a video as often as it is asked, so the list showed it
  twice. A video already in the queue (or in the mix or playlist that plays), or the one playing with no queue yet,
  is left where it is, and the notice says where it is.
- **Started hidden, the player loads YouTube only when it is first shown** (Win+/, or a later launch). Until then
  the web view holds no page: a YouTube page costs some 300 MB in its renderer, and more on the GPU, for a window
  that may stay hidden for hours. Trimming a window hidden later (Ctrl+H) waits on SdlVulkan.Renderer#168.

## 0.1.21 (2026-11-05)

- **Compact mode covers the whole page again**: in a wide window the video's title, channel and like row, and the
  related videos, drew over the compact player and its controls. YouTube now names its player container for view
  transitions, which made that container a stacking context of its own, so the player's place above the page no
  longer reached past it. Compact clears those names; the page check now looks at a wide window as well.
- **YouTube's fullscreen keeps its full controls**: now and then they came up tiny (a short progress bar and three
  buttons in the corner, paused or playing), with the desktop showing at the bottom. The window grows within
  WebView2's fullscreen event, while the page is still switching, and YouTube could measure its player in that
  instant at nothing and keep the controls it laid out for that until the next real resize. Once the window has
  settled, the page has YouTube measure the player again when its controls do not span it.
- **The log says how long the player took to stop**, after its `exiting` line: a close that felt slow shows whether
  the player's way out was (saving the settings, closing the web view and the GPU), and an `exiting` with no
  `stopped` after it is a player that hung or died on the way out.

## 0.1.20 (2026-10-31)

- **The log says what the GPU did**: which one the renderer chose, any frame that took the GPU over its budget,
  and a fence that ran late or a device that was lost. The Adreno X1-85 has hung (Windows' GPU timeout) about twice a
  week since June, and nothing logged could say whether a frame of the player's ran long first.
- **SdlVulkan.Renderer 7.78** (from 7.72): the renderer waits for the GPU before it destroys its pipelines when the
  player closes, where it destroyed them under a frame still in flight (Vulkan's validation layer reported it at every
  exit). 7.77 also lets `SDLVK_VALIDATION=1` turn the validation layer on in this Release build, with the Vulkan SDK
  installed.

## 0.1.19 (2026-10-26)

- **The log says when the player starts and why it stops**: the strip's close button, an update, a quit from
  outside (Alt+F4, the taskbar, Windows), or the GPU given up on by the renderer, which until now ended the player
  as quietly as a quit. A start with no stop after it is a player that died without a word.

## 0.1.18 (2026-10-19)

- **A video paused before an update stays paused after it**, signed in too. YouTube plays a video again after a
  pause when it takes up where the watch history left off, which undid the single pause 0.1.16 gave it. The video
  now stays paused until you play it, or for 15 seconds.

## 0.1.17 (2026-10-19)

- **Ctrl+Q over a thumbnail queues its video** in a search's results and the home feed too. A moment over a thumbnail
  there, YouTube plays a preview over it, and Ctrl+Q found the preview rather than the video; it worked only over
  the title.

## 0.1.16 (2026-10-19)

- **An update picks up where you left off.** After updating itself the player comes back with compact as it was
  (it was always turned on), a paused video still paused, and the window still folded to its strip if it was.
  Updating from 0.1.15 keeps compact; the rest needs the old version to be this one or later.

## 0.1.15 (2026-10-19)

- **The queue and home work again.** YouTube changed how its page runs commands, and Ctrl+Q, the queue's list and
  the strip's previous in a queue said "Cannot queue on this page"; home reloaded the page and stopped the video
  playing in the background. Both go through YouTube's new way now.

## 0.1.14 (2026-10-19)

- **YtPlayer updates itself.** With a newer release out, the help panel offers **Update to …**: the player
  downloads it, checks it against the checksum GitHub lists, and restarts as the new version, with the video that
  was playing at its time. Nothing shows until the new version's window. Only a release downloaded from GitHub
  updates itself (its zip now carries a `VERSION` file, which marks it); this one, 0.1.13 and before, are updated
  by hand one last time.
- **0.1.13 could crash at start** when GitHub answered its update check before the page had loaded
  (`WebView2 is not ready yet`). The answer now waits for the page.

## 0.1.13 (2026-10-19)

- **Help, in the strip and on F1.** The `?` button (and F1, in the page or on the strip) shows the keys, the version,
  and whether a newer YtPlayer is out, over the page. The player asks GitHub for its latest release once a day at
  start and each time help opens; while a newer one is out the `?` wears a red dot, and the panel links to the
  release. Nothing updates itself. The narrowest window is a button wider (348). The panel closes on its
  `×`, on Esc, or on a click outside it.

## 0.1.12 (2026-10-16)

- **The strip has hide and fullscreen buttons.** Hide (`—`) takes the window out of sight as Ctrl+H does, and
  Win+/ brings it back. Fullscreen (the four corners) is YouTube's own fullscreen, on Windows: the press reaches
  the page through the DevTools protocol, as the user's gesture a page needs to go fullscreen.
- **The player no longer crashes when the web view cannot take focus.** Activating the window (Alt+Tab, the
  taskbar, Win+/) could end it with `Win32Exception (0x800707DC): The specified tag was not found`, thrown by
  WebView2's `MoveFocus`. SdlVulkan.Renderer 7.72 reports that failure rather than throwing it
  (SharpAstro/SdlVulkan.Renderer#137).
- **A crash is written to `ytplayer.log`** with its stack, and so is an exception from a background task that
  nothing waited on. Until now a crash showed up only in Windows' event log.
