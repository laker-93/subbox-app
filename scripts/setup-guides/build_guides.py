"""Build the six Sub-box onboarding guides, a chooser page, an overview of what Sub-box does,
and the feature guides (artwork, grid fixes) behind their own hub page, so the onboarding
chooser stays short.

One per computer (Mac, Windows) × starting point: a quick start, dropping a few tracks
into the app (no DJ software needed), or a Rekordbox or Serato library.

Writes <out>/site/ (every page a full HTML document, ready for www.sub-box.net) and
<out>/artifact/ (the chooser as a bare body for the Artifact skeleton, the guides as
full documents published beside it). Both share img/.
"""
import shutil
import struct
import sys
from pathlib import Path

OUT = Path(sys.argv[1])
IMG = OUT / "img"
RELEASES = "https://github.com/laker-93/subbox-app/releases/latest"
# Release assets carry no version in their names (subbox-app#276), so these always
# fetch the newest build.
DOWNLOAD = RELEASES + "/download/"
DISCORD = "https://discord.gg/mqrRbex3hs"

# Where the chooser lives relative to a guide, and the guides relative to the chooser.
# On www.sub-box.net (the "app" target) the chooser is /setup.html and the guides sit
# in /setup/; elsewhere they all share one folder. Set per target below.
HOME = "index.html"
GUIDES = ""
# The feature-guides hub (guides.html), beside the chooser, as a guide page links to it.
HUB = "guides.html"

OS_NAME = {"mac": "Mac", "windows": "Windows"}
SW_NAME = {"quick-start": "Quick start", "rekordbox": "Rekordbox", "serato": "Serato"}
SOFTWARE = ("quick-start", "rekordbox", "serato")

HEAD = """<title>{title}</title>
<meta name="description" content="{desc}">
{viewport_meta}<style>
/* Layout: one reading column, a sticky bar that switches between the four guides,
   three parts in order, each a numbered list of steps with the app's own screens. */
:root {
  --bg: #f5f6f8; --surface: #ffffff; --line: #dcdfe5; --fg: #14161a; --muted: #5b6372;
  --accent: #2b5cf0; --accent-fg: #ffffff; --accent-soft: #e6ecfe; --note: #fff6e0; --note-line: #f0d48a;
  --shot-bg: #0c0d0f;
  /* System fonts only: a font CDN would send every visitor's IP to a third party
     that sub-box.net's privacy notice doesn't name. */
  --display: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --body: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --bg: #0c0d0f; --surface: #15171b; --line: #272b33; --fg: #eceef2; --muted: #9aa2b0;
  --accent: #4772ff; --accent-fg: #ffffff; --accent-soft: #18213d; --note: #241f12; --note-line: #5a4a1f;
  color-scheme: dark; } }
:root[data-theme="dark"] {
  --bg: #0c0d0f; --surface: #15171b; --line: #272b33; --fg: #eceef2; --muted: #9aa2b0;
  --accent: #4772ff; --accent-fg: #ffffff; --accent-soft: #18213d; --note: #241f12; --note-line: #5a4a1f;
  color-scheme: dark; }

* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 400 17px/1.6 var(--body); -webkit-font-smoothing: antialiased; }
a { color: var(--accent); text-underline-offset: 3px; }
a:focus-visible, button:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 6px; }
body::before { content: ""; position: fixed; inset: 0 0 auto; height: env(safe-area-inset-top, 0px); z-index: 10; background: var(--bg); }

.bar { position: sticky; top: env(safe-area-inset-top, 0px); z-index: 5; background: color-mix(in srgb, var(--bg) 88%, transparent);
  backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); border-bottom: 1px solid var(--line); }
.bar-in, .wrap { max-width: 780px; margin: 0 auto; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
.bar-in { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; padding-block: 10px; }
.mark { display: flex; align-items: center; gap: 8px; font: 700 18px/1 var(--display); color: var(--fg); text-decoration: none; margin-right: auto; }
.mark svg { width: 22px; height: 22px; }
.seg { display: inline-flex; padding: 3px; gap: 2px; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
.seg a { padding: 4px 11px; border-radius: 6px; font-size: 14px; font-weight: 500; color: var(--muted); text-decoration: none; }
.seg a[aria-current="page"] { background: var(--accent-soft); color: var(--fg); }
.seg a:hover { color: var(--fg); }

.wrap { padding-block: 40px 72px; display: grid; gap: 48px; }
header.hero { display: grid; gap: 14px; }
.eyebrow { font: 600 12px/1 var(--body); letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
h1 { font: 700 clamp(30px, 6vw, 42px)/1.12 var(--display); letter-spacing: -.01em; margin: 0; text-wrap: balance; }
h2 { font: 700 24px/1.25 var(--display); margin: 0; text-wrap: balance; }
.lede { margin: 0; color: var(--muted); max-width: 62ch; }

section.part { display: grid; gap: 20px; }
/* A jump to a part (#p3 from the quick start) clears the sticky bar and shows the part's eyebrow. */
.part-head h2 { scroll-margin-top: 100px; }
.part-head { display: grid; gap: 4px; padding-top: 4px; border-top: 1px solid var(--line); }
.part-head .eyebrow { padding-top: 22px; }
ol.steps { list-style: none; margin: 0; padding: 0; counter-reset: step; display: grid; gap: 26px; }
ol.steps > li { counter-increment: step; display: grid; grid-template-columns: 32px minmax(0, 1fr); gap: 0 14px; }
ol.steps > li::before { content: counter(step); grid-row: 1 / span 20; width: 30px; height: 30px; border-radius: 50%;
  display: grid; place-items: center; background: var(--accent); color: var(--accent-fg); font: 600 15px/1 var(--body); font-variant-numeric: tabular-nums; margin-top: 1px; }
ol.steps > li > * { grid-column: 2; min-width: 0; }
ol.steps p { margin: 0 0 8px; max-width: 64ch; }
ol.steps p:last-child { margin-bottom: 0; }
ol.steps ul { margin: 4px 0 8px; padding-left: 20px; display: grid; gap: 4px; }

.ui { display: inline-block; padding: 0 7px; border-radius: 5px; background: var(--accent); color: var(--accent-fg); font-weight: 600; font-size: .92em; line-height: 1.6; white-space: nowrap; }
.menu { font-family: var(--mono); font-size: .86em; padding: 1px 6px; border: 1px solid var(--line); border-radius: 5px; background: var(--surface); white-space: normal; }
.menu i { font-style: normal; color: var(--muted); padding: 0 2px; }
code, .file { font-family: var(--mono); font-size: .86em; background: var(--surface); border: 1px solid var(--line); border-radius: 5px; padding: 1px 5px; overflow-wrap: anywhere; }
.quote { font-weight: 600; }

figure { margin: 12px 0 4px; display: grid; gap: 8px; }
figure img { display: block; width: 100%; height: auto; border-radius: 10px; border: 1px solid var(--line); background: var(--shot-bg); }
figure.narrow img { max-width: 360px; }
figure.mid img { max-width: 540px; }
figcaption { font-size: 14px; color: var(--muted); }

.note { margin: 10px 0 2px; padding: 12px 14px; border-radius: 10px; background: var(--note); border: 1px solid var(--note-line); font-size: 15.5px; display: grid; gap: 6px; }
.note p { margin: 0; }
.note strong { font-weight: 600; }
.note.skip { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 35%, transparent); max-width: 62ch; }
.cmd { display: flex; gap: 8px; align-items: stretch; flex-wrap: wrap; }
.cmd code { flex: 1 1 240px; padding: 8px 10px; font-size: 14px; }
.cmd button { font: 600 14px/1 var(--body); padding: 0 14px; min-height: 36px; border-radius: 6px; border: 1px solid var(--line); background: var(--surface); color: var(--fg); cursor: pointer; }
.btn { display: inline-flex; align-items: center; gap: 8px; padding: 10px 16px; border-radius: 8px; background: var(--accent); color: var(--accent-fg); font-weight: 600; text-decoration: none; margin: 4px 0 8px; }
.btn:hover { filter: brightness(1.08); }
.btn.alt { background: var(--surface); color: var(--fg); border: 1px solid var(--line); }
p:has(> .btn) { display: flex; flex-wrap: wrap; gap: 0 10px; }
/* Matches the numbered amber outlines drawn on the screenshots. */
.n { display: inline-grid; place-items: center; width: 1.35em; height: 1.35em; border-radius: 50%; background: #ffb020; color: #14161a; font-weight: 700; font-size: .8em; vertical-align: .1em; }

details { border: 1px solid var(--line); border-radius: 10px; background: var(--surface); padding: 0 16px; }
details + details { margin-top: 10px; }
summary { cursor: pointer; padding: 13px 0; font-weight: 600; }
details p { margin: 0 0 14px; max-width: 64ch; }
footer { color: var(--muted); font-size: 15px; border-top: 1px solid var(--line); padding-top: 22px; }

/* Chooser */
.choose { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.card { display: grid; gap: 6px; padding: 20px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface); color: var(--fg); text-decoration: none; }
.card:hover { border-color: var(--accent); }
.card b { font: 700 19px/1.3 var(--display); }
.card span { color: var(--muted); font-size: 15px; }

/* Overview: each feature is a row that opens to a short bullet list. */
.feats { display: grid; gap: 10px; }
details.feat { padding: 0; border-radius: 12px; }
details.feat + details.feat { margin-top: 0; }
.feat summary { list-style: none; display: grid; grid-template-columns: 40px minmax(0, 1fr) 20px; align-items: center; gap: 2px 14px; padding: 14px 16px; }
.feat summary::-webkit-details-marker { display: none; }
.feat summary > svg:first-child { grid-row: 1 / span 2; width: 40px; height: 40px; padding: 9px; border-radius: 10px; background: var(--accent-soft); color: var(--accent); }
.feat summary b { font: 700 17px/1.35 var(--display); text-wrap: balance; }
.feat summary span { grid-column: 2; color: var(--muted); font-size: 15px; font-weight: 400; line-height: 1.45; }
.feat .chev { grid-column: 3; grid-row: 1 / span 2; width: 20px; height: 20px; color: var(--muted); transition: transform .15s; }
.feat[open] .chev { transform: rotate(180deg); }
.feat summary:hover b { color: var(--accent); }
.feat ul { margin: 0; padding: 2px 16px 16px 90px; display: grid; gap: 6px; font-size: 16px; max-width: 72ch; }
.feat-tools { display: flex; justify-content: flex-end; margin: -36px 0 -40px; }
.feat-tools button { font: 500 14px/1 var(--body); color: var(--accent); background: none; border: 0; padding: 4px 0; cursor: pointer; }
/* Phone guide: the username box that fills in the server address, and the app cards. */
.field { display: grid; gap: 6px; max-width: 420px; }
.field label { font-weight: 600; font-size: 15px; }
.field input { font: 400 16px/1.4 var(--body); padding: 9px 11px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface); color: var(--fg); }
.field input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.apps { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.app { display: grid; gap: 6px; align-content: start; padding: 18px 20px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface); }
.app b { font: 700 18px/1.3 var(--display); }
.app .price { font-size: 13px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; }
.app p { margin: 0; color: var(--muted); font-size: 15px; }
.app .btn { justify-self: start; margin: 6px 0 0; }
.platform { display: grid; gap: 12px; }
.platform h3 { font: 700 19px/1.3 var(--display); margin: 0; }
@media (max-width: 560px) { .apps { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 560px) { .part-head h2 { scroll-margin-top: 150px; } .choose { grid-template-columns: minmax(0, 1fr); } body { font-size: 16px; } .feat ul { padding-left: 34px; } }
@media (prefers-reduced-motion: reduce) { * { scroll-behavior: auto !important; } }
</style>"""

LOGO = ('<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="4" fill="currentColor" opacity=".12"/>'
        '<g stroke="currentColor" stroke-width="1.8" stroke-linecap="round">'
        '<path d="M5 10v4M8 7v10M11 9v6M14 5v14M17 8v8M20 11v2"/></g></svg>')

COPY_JS = """<script>
document.querySelectorAll('[data-copy]').forEach(function (b) {
  b.addEventListener('click', function () {
    var code = document.getElementById(b.getAttribute('data-copy'));
    var done = function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1600); };
    var select = function () { var r = document.createRange(); r.selectNodeContents(code); var s = getSelection(); s.removeAllRanges(); s.addRange(r); };
    try { navigator.clipboard.writeText(code.textContent).then(done, select); } catch (e) { select(); }
  });
});
</script>"""


def page_name(os_, sw):
    return f"{os_}-{sw}.html"


def bar(os_=None, sw=None, home=False):
    def seg(items, current, link):
        here = ' aria-current="page"'
        return '<nav class="seg" aria-label="{}">{}</nav>'.format(
            items[0][2],
            "".join(f'<a href="{link(k)}"{here if k == current else ""}>{label}</a>'
                    for k, label, _ in items))
    inner = f'<a class="mark" href="{HOME if os_ or home else ""}">{LOGO}Sub-box</a>'
    if os_:
        inner += seg([("mac", "Mac", "Computer"), ("windows", "Windows", "Computer")], os_,
                     lambda k: page_name(k, sw))
        inner += seg([(k, SW_NAME[k], "Starting point") for k in SOFTWARE], sw,
                     lambda k: page_name(os_, k))
    return f'<div class="bar"><div class="bar-in">{inner}</div></div>'


def fig(src, alt, caption=None, size=""):
    cls = f' class="{size}"' if size else ""
    cap = f"<figcaption>{caption}</figcaption>" if caption else ""
    # Real dimensions reserve each screenshot's space before it lazy-loads, so a jump to
    # #p3 (from the quick start) isn't pushed off-screen by the images above it.
    with open(IMG / f"{src}.png", "rb") as f:
        w, h = struct.unpack(">II", f.read(24)[16:24])
    return f'<figure{cls}><img src="img/{src}.png" alt="{alt}" width="{w}" height="{h}" loading="lazy">{cap}</figure>'


def ui(text):
    return f'<span class="ui">{text}</span>'


def menu(*parts):
    return '<span class="menu">' + "<i>›</i>".join(parts) + "</span>"


def install_mac():
    return f"""
<li><p><strong>Download Sub-box.</strong> Click the button for your Mac:</p>
<p><a class="btn" href="{DOWNLOAD}Subbox-mac-arm64.dmg">Download for Apple silicon (M1 or later)</a>
<a class="btn alt" href="{DOWNLOAD}Subbox-mac-x64.dmg">Download for Intel Mac</a></p>
<details><summary>Not sure which Mac you have?</summary>
<p>Click the Apple menu, then {menu("About This Mac")}. <span class="quote">Chip: Apple M1</span> (or M2, M3, M4…) means Apple silicon. <span class="quote">Processor: Intel</span> means Intel.</p></details></li>

<li><p><strong>Install it.</strong> Open the <span class="file">.dmg</span> you downloaded and drag <span class="quote">Subbox</span> onto the <span class="quote">Applications</span> folder in the same window.</p></li>

<li><p><strong>Open it once.</strong> Double-click <span class="quote">Subbox</span> in your Applications folder. Your Mac stops it with a message that starts <span class="quote">“Subbox” Not Opened</span> or <span class="quote">Apple could not verify…</span>. Click <span class="quote">Done</span>, not Move to Trash.</p></li>

<li><p><strong>Allow it.</strong> Open {menu("System Settings", "Privacy & Security")} and scroll down. Next to <span class="quote">“Subbox” was blocked</span>, click <span class="quote">Open Anyway</span>, enter your Mac password, then click <span class="quote">Open Anyway</span> again. Sub-box opens.</p>
<div class="note"><p><strong>Why?</strong> Sub-box isn’t from the App Store yet, so macOS asks you to confirm you trust it. You only do this once.</p></div>
<details><summary>Still not working?</summary>
<p>Open Terminal (Applications › Utilities), paste this line, press Return, then open Sub-box again:</p>
<div class="cmd"><code id="xattr">xattr -cr /Applications/Subbox.app</code><button type="button" data-copy="xattr">Copy</button></div>
<p></p></details></li>"""


def install_windows():
    return f"""
<li><p><strong>Download Sub-box.</strong> This one file works on every Windows PC.</p>
<p><a class="btn" href="{DOWNLOAD}Subbox-win.exe">Download for Windows</a></p>
<p>If your browser says the file isn’t commonly downloaded, choose <span class="quote">Keep</span>. In Edge, that’s the <span class="quote">…</span> menu, then <span class="quote">Keep</span>, <span class="quote">Show more</span>, <span class="quote">Keep anyway</span>.</p></li>

<li><p><strong>Run it.</strong> Open the file you downloaded. Windows shows a blue box, <span class="quote">Windows protected your PC</span>. Click <span class="quote">More info</span>, then <span class="quote">Run anyway</span>.</p>
<div class="note"><p><strong>Why?</strong> Sub-box isn’t signed with a Microsoft certificate yet, so Windows asks you to confirm you trust it. You only see this when installing.</p></div></li>

<li><p><strong>Finish installing.</strong> Keep the default choices and click through to <span class="quote">Finish</span>. Sub-box opens, and there’s a shortcut on your desktop.</p></li>"""


def sign_in():
    return f"""
<li><p><strong>Click {ui("Login")}</strong></p>
{fig("landing", "The Sub-box start screen, with the Login button outlined")}</li>
<li><p><strong>Enter your username and password</strong> and click {ui("Login")}. Leave <span class="quote">Remember me</span> ticked so you stay signed in.</p>
{fig("login", "The login box, with the Login button outlined", size="narrow")}</li>"""


def mac_allow(folders):
    return ("<div class=\"note\"><p>If your Mac asks whether Sub-box can access your " + folders + " folder, click "
            "<span class=\"quote\">Allow</span>.</p></div>")


def upload_rekordbox(os_):
    path = "/Users/<i>you</i>/Library/Pioneer/rekordbox" if os_ == "mac" else r"C:\Users\<i>you</i>\AppData\Roaming\Pioneer\rekordbox"
    allow = mac_allow("Documents or Music") if os_ == "mac" else ""
    # Taken by hand in Rekordbox on a Mac (#281); there's no Windows one.
    export = (fig("rb-export", "Rekordbox on a Mac with the File menu open and Export Collection in xml format highlighted") + "\n"
              if os_ == "mac" else "")
    return f"""
<li><p><strong>Read your library in Sub-box.</strong> Click <span class="quote">Sync</span> at the top right <span class="n">1</span>, choose <span class="quote">Rekordbox</span> <span class="n">2</span>, then click {ui("Read Library")} <span class="n">3</span>. Sub-box finds your Rekordbox 6 or 7 library by itself, usually in <span class="file">{path}</span>. There’s nothing to export from Rekordbox, and nothing is uploaded yet.</p>
{fig("rb-start", "The Sync screen: Sync, Rekordbox and Read Library outlined and numbered 1 to 3")}{allow}
<details><summary>It can’t find my library, or it’s somewhere else</summary>
<p>Click the gear next to <span class="quote">Sync From Rekordbox</span>, then the <span class="quote">Rekordbox Library</span> button, and pick the folder that holds <span class="file">master.db</span>.</p>
{fig("rb-settings", "Upload Settings with Change Rekordbox Library outlined", size="mid")}</details>
<details><summary>I’d rather use an exported XML file</summary>
<p>In Rekordbox, choose {menu("File", "Export Collection in xml format")} and save the file in your Documents folder. In Sub-box, click <span class="quote">Use an exported XML file instead</span> and pick that file. Don’t move or rename music files in between: Sub-box looks for each track where the file says it is.</p>
{export}</details></li>

<li><p><strong>Click {ui("Upload")}.</strong> Every playlist is ticked. Untick any you don’t want to send. Leave <span class="quote">Import metadata only</span> unticked.</p>
{fig("rb-preview", "Preview Changes: three playlists ticked, 13 tracks, with the Upload button outlined")}</li>

<li><p><strong>Wait for <span class="quote">Added to your library</span>.</strong> Keep Sub-box open while it works. A big library can take a while. Your tracks are then ready to play, and Sub-box goes on checking their beat grids. When that finishes it says <span class="quote">Done</span>.</p>
{fig("rb-done", "Added to your library: 13 tracks uploaded and added, with the beat grids still being checked")}</li>

<li><p><strong>Find your playlists.</strong> Click <span class="quote">Library</span> at the top right. Your playlists are in the sidebar, in the same folders as in Rekordbox, with their cue points.</p>
{fig("rb-playlist", "The Warm Up playlist open inside the Gigs folder, each track showing 3 cues")}</li>"""


def upload_serato(os_):
    path = "/Users/<i>you</i>/Music/_Serato_" if os_ == "mac" else r"C:\Users\<i>you</i>\Music\_Serato_"
    allow = mac_allow("Music") if os_ == "mac" else ""
    return f"""
<li><p><strong>Quit Serato DJ.</strong> Serato saves your crates when it closes, so Sub-box then reads your latest changes.</p></li>

<li><p><strong>Read your library in Sub-box.</strong> Click <span class="quote">Sync</span> at the top right <span class="n">1</span>, choose <span class="quote">Serato</span> <span class="n">2</span>, then click {ui("Read Library")} <span class="n">3</span>. Sub-box finds your Serato folder by itself, usually <span class="file">{path}</span>. Nothing is uploaded yet.</p>
{fig("se-start", "The Sync screen: Sync, Serato and Read Library outlined and numbered 1 to 3")}{allow}
<details><summary>It says “No Serato library found”, or my library is on an external drive</summary>
<p>Click the gear next to <span class="quote">Sync From Serato</span>, then <span class="quote">Change Serato Folder</span>, and pick your <span class="file">_Serato_</span> folder. On an external drive it’s at the top level of the drive.</p>
{fig("se-settings", "Upload Settings with Change Serato Folder outlined", size="mid")}</details></li>

<li><p><strong>Click {ui("Upload")}.</strong> Every crate is ticked. Untick any you don’t want to send. Leave <span class="quote">Playlists only</span> unticked.</p>
{fig("se-preview", "Preview Changes: three crates ticked, 11 tracks, with the Upload button outlined")}</li>

<li><p><strong>Wait for <span class="quote">Added to your library</span>.</strong> Keep Sub-box open while it works. A big library can take a while. Your tracks are then ready to play, and Sub-box goes on checking their beat grids. When that finishes it says <span class="quote">Done</span>.</p>
{fig("se-done", "Added to your library: 11 tracks uploaded and added, with the beat grids still being checked")}</li>

<li><p><strong>Find your crates.</strong> Click <span class="quote">Library</span> at the top right. Each crate is now a playlist in the sidebar, subcrates sit inside folders, and your hot cues come with them.</p>
{fig("se-playlist", "The Warm Up playlist open inside the Gigs folder, each track showing 3 cues")}</li>"""


def upload_drop(os_):
    return f"""
<li><p><strong>Open the drop box.</strong> Click <span class="quote">Sync</span> at the top right <span class="n">1</span>, then <span class="quote">Files</span> <span class="n">2</span>. The box says <span class="quote">Drop audio files or a folder here</span> <span class="n">3</span>.</p>
{fig("dz-start", "The Sync screen: Sync, Files and the drop box outlined and numbered 1 to 3")}
<div class="note"><p>Using Sub-box in a web browser instead? The box is in the same place.</p></div></li>

<li><p><strong>Drag a few tracks onto the box.</strong> A handful of favourites is enough to try Sub-box. You can also drop a whole folder, or click {ui("Choose Files")} or {ui("Choose Folder")} instead of dragging.</p>
<div class="note"><p>Your files stay as they are. Sub-box uploads a copy and doesn’t change the files on your computer.</p></div></li>

<li><p><strong>Wait for <span class="quote">Added to your library</span>.</strong> Keep Sub-box open until it says so. Your tracks are then ready to play, and Sub-box goes on checking their beat grids. When that finishes it says <span class="quote">Done</span>.</p>
{fig("dz-done", "Added to your library: 4 tracks added, with the beat grids still being checked")}</li>

<li><p><strong>Find your tracks.</strong> Click <span class="quote">Library</span> at the top right, then <span class="quote">Tracks</span> in the sidebar. Click one to play it.</p>
{fig("dz-library", "The Tracks page listing the 4 dropped tracks, with Tracks outlined in the sidebar")}</li>"""


def watch_folder(os_):
    allow = mac_allow("Music, Downloads or Documents") if os_ == "mac" else ""
    return f"""
<section class="part" aria-labelledby="p3b"><div class="part-head"><div class="eyebrow">Optional</div><h2 id="p3b">Upload new music automatically</h2></div>
<p class="lede">If you save new tracks into one folder, Sub-box can watch it and upload anything that lands there.</p>
<ol class="steps">
<li><p><strong>Pick the folder.</strong> Click <span class="quote">Sync</span>, then <span class="quote">Watch</span>. Click {ui("Select Directory")} <span class="n">1</span> and choose the folder (the button then reads <span class="quote">Change Directory</span>). Folders inside it are included. Then click {ui("Start Watching")} <span class="n">2</span>.</p>
{fig("wa-ready", "The Watch screen with the chosen folder, Change Directory and Start Watching outlined and numbered 1 and 2")}{allow}
<div class="note"><p>Sub-box uploads every track already in the folder, then each new one you save there, for as long as the app is open. It doesn’t move, rename or convert them, but it does add a small ID tag to each file so it can recognise the track later. Click <span class="quote">Stop Watching</span> to turn it off.</p></div></li>
</ol></section>"""


def troubleshooting_drop():
    return f"""
<details><summary>Some files were “skipped”</summary>
<p>Sub-box uploads MP3, FLAC, WAV, AIFF, AAC, M4A, OGG and Opus files. Anything else, empty files and folders whose name starts with a dot are skipped, and the list says why. Everything else uploads normally.</p></details>
<details><summary>Some tracks are “left out”, or fewer were added than I dropped</summary>
<p>Sub-box couldn’t add them to your library, usually because the file is damaged. Take a screenshot and send it to us on <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>.</p></details>
<details><summary>It says “Your library is full”</summary>
<p>What you dropped adds up to more than the space left on your account. Nothing was uploaded. Drop fewer tracks and try again.</p></details>
<details><summary>A track shows up twice after I uploaded my Rekordbox or Serato library</summary>
<p>Sub-box tags the copy it keeps, not the file on your computer, so it can’t tell that a dropped track and the same track from your DJ library are one track. If you plan to upload your library later, try Sub-box with tracks that aren’t in it, or delete the dropped copies afterwards.</p></details>"""


def next_steps(os_):
    # #p3 skips install and sign-in, which the quick start has already done.
    links = " or ".join(f'<a href="{page_name(os_, s)}#p3">{SW_NAME[s]}</a>' for s in ("rekordbox", "serato"))
    return f"""
<section class="part" aria-labelledby="p5"><div class="part-head"><div class="eyebrow">When you’re ready</div><h2 id="p5">Bring in your playlists and cue points</h2></div>
<p class="lede">Dropping files brings in tracks. If you use {links}, upload your library from there and Sub-box adds your playlists, folders, cue points and beatgrids.</p>
<p class="lede">You’ve already installed Sub-box and signed in, so those links open the {SW_NAME["rekordbox"]} and {SW_NAME["serato"]} guides at the upload part. You don’t need to install it again.</p></section>"""


def troubleshooting(sw):
    container = "playlist" if sw == "rekordbox" else "crate"
    if sw == "rekordbox":
        # The Rekordbox screen's own words (sync-rekordbox.tsx), which differ from Serato's (#283).
        skipped = """<details><summary>Some tracks are “not found on this computer”</summary>
<p>Their file was moved or deleted after Rekordbox last saw it, so they weren’t uploaded, and the playlists they’re in are missing them. The import’s page lists them. Fix them in Rekordbox (a warning icon marks a missing file; relocate it), then upload again. Tracks already uploaded aren’t sent twice.</p></details>
<details><summary>Some tracks are “already in your library”</summary>
<p>An earlier upload already sent them. That’s harmless, and they weren’t sent again.</p></details>
<details><summary>What is “Tracks not in any playlist”?</summary>
<p>The tracks in your Rekordbox collection that aren’t in any playlist. Leave it ticked to upload them too: they land in your library without a playlist. Untick it to upload only your playlists.</p></details>"""
    else:
        skipped = """<details><summary>Some tracks are “left out” or “not found on this computer”</summary>
<p>Those files were moved or deleted after Serato last saw them. Everything else uploaded normally. In Serato, use <span class="quote">Relocate Lost Files</span> to find them, quit Serato, then upload again. Tracks already uploaded aren’t sent twice.</p></details>"""
    return f"""
<details><summary>It says “Your library is full”</summary>
<p>The playlists you ticked add up to more than the space on your account. Nothing was uploaded. Go back, untick some {container}s and try again.</p></details>
{skipped}
<details><summary>The upload failed</summary>
<p>Click <span class="quote">Retry</span>. Files that were already sent aren’t sent again. If it fails again, take a screenshot and send it to us on <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>.</p></details>
<details><summary>I want to add more music later</summary>
<p>Do the upload part again and tick only the new {container}s. Tracks you add to {SW_NAME[sw]} later need a new upload to appear in Sub-box.</p></details>"""


def guide(os_, sw):
    install = install_mac() if os_ == "mac" else install_windows()
    skip = ""
    if sw == "quick-start":
        title = f"Try Sub-box on {OS_NAME[os_]}"
        desc = f"Install the Sub-box desktop app on a {OS_NAME[os_]} and drag in a few tracks to try it. No DJ software needed."
        eyebrow = f"{OS_NAME[os_]} · Quick start"
        h1 = "Try Sub-box with a few tracks"
        part3 = "Drop in a few tracks"
        upload, trouble = upload_drop(os_), troubleshooting_drop()
        extra, after = watch_folder(os_), next_steps(os_)
    else:
        thing = "playlists" if sw == "rekordbox" else "crates"
        title = f"Sub-box for {SW_NAME[sw]} on {OS_NAME[os_]}"
        desc = f"Install the Sub-box desktop app on a {OS_NAME[os_]} and upload your {SW_NAME[sw]} playlists."
        eyebrow = f"{OS_NAME[os_]} · {SW_NAME[sw]}"
        h1 = f"Export from {SW_NAME[sw]} to Sub-box"
        part3 = f"Upload your {SW_NAME[sw]} {thing}"
        upload = upload_rekordbox(os_) if sw == "rekordbox" else upload_serato(os_)
        trouble, extra, after = troubleshooting(sw), "", ""
        skip = (f'<div class="note skip"><p><strong>Already installed Sub-box?</strong> If you did the '
                f'<a href="{page_name(os_, "quick-start")}">quick start</a>, or Sub-box is already on this computer, '
                f'you don’t need to install it again. <a href="#p3">Skip to Part 3: {part3}</a>.</p></div>')
    update = ("When a new version comes out, Sub-box tells you. Get it with the same download button and repeat steps 2 to 4."
              if os_ == "mac" else "Sub-box checks for new versions when it starts.")
    body = f"""{bar(os_, sw)}
<main class="wrap">
<header class="hero">
<div class="eyebrow">Getting started · {eyebrow}</div>
<h1>{h1}</h1>
{skip}
</header>

<section class="part" aria-labelledby="p1"><div class="part-head"><div class="eyebrow">Part 1 of 3</div><h2 id="p1">Install Sub-box</h2></div>
<ol class="steps">{install}</ol>
<p class="lede">{update}</p></section>

<section class="part" aria-labelledby="p2"><div class="part-head"><div class="eyebrow">Part 2 of 3</div><h2 id="p2">Sign in</h2></div>
<ol class="steps">{sign_in()}</ol></section>

<section class="part" aria-labelledby="p3"><div class="part-head"><div class="eyebrow">Part 3 of 3</div><h2 id="p3">{part3}</h2></div>
<ol class="steps">{upload}</ol></section>
{extra}

<section class="part" aria-labelledby="p4"><div class="part-head"><div class="eyebrow">If something goes wrong</div><h2 id="p4">Common problems</h2></div>
<div>{trouble}</div></section>
{after}
<footer>Stuck? Ask on the Sub-box <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>. Starting from somewhere else, or on a different computer? Switch guide at the top of the page.</footer>
</main>
{COPY_JS}"""
    return HEAD.replace("{title}", title).replace("{desc}", desc), body


# Subsonic apps for the phone guide: (name, price, why, store link). Store links checked
# 2026-11-06. Every pooled or dedicated user's Navidrome answers at navidrome{user}.<domain>
# (pymix services/traefik_routes.py), and its account has the Sub-box password.
PHONE_APPS = {
    "ios": [
        ("Amperfy", "Free", "Open source. Downloads for offline listening, CarPlay. Needs a recent iOS version.",
         "https://apps.apple.com/app/id1530145038"),
        ("substreamer", "Free", "Works on older iPhones too. Downloads for offline listening, CarPlay.",
         "https://apps.apple.com/app/id1012991665"),
        ("play:Sub", "Paid", "A long-standing, polished Subsonic player, with offline caching and CarPlay.",
         "https://apps.apple.com/app/id955329386"),
    ],
    "android": [
        ("Symfonium", "Free trial, then a one-off purchase", "The most complete Subsonic player on Android: offline, Android Auto, casting.",
         "https://play.google.com/store/apps/details?id=app.symfonik.music.player"),
        ("substreamer", "Free", "Simple and free. Downloads for offline listening, Android Auto.",
         "https://play.google.com/store/apps/details?id=com.ghenry22.substream2"),
    ],
}

PHONE_JS = """<script>
(() => {
  const input = document.getElementById("nd-user");
  const out = document.querySelectorAll("[data-nd-host]");
  const users = document.querySelectorAll("[data-nd-user]");
  // A link can carry the username (phone.html?u=name), so an email or the app can open it filled in.
  let u = "";
  try { u = new URLSearchParams(location.search).get("u") || ""; } catch (e) {}
  const show = () => {
    const name = input.value.trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
    out.forEach(el => {
      if (name) el.textContent = "https://navidrome" + name + ".sub-box.net";
      else el.innerHTML = "https://navidrome<i>yourusername</i>.sub-box.net";
    });
    users.forEach(el => { el.textContent = name || "your Sub-box username"; });
  };
  input.closest(".field").hidden = false;
  if (u) input.value = u;
  input.addEventListener("input", show);
  show();
})();
</script>"""


def phone():
    def apps(platform):
        return '<div class="apps">' + "".join(
            f'<div class="app"><b>{name}</b><span class="price">{price}</span><p>{why}</p>'
            f'<a class="btn" href="{link}" target="_blank" rel="noopener">'
            f'{"Get it on the App Store" if platform == "ios" else "Get it on Google Play"}</a></div>'
            for name, price, why, link in PHONE_APPS[platform]) + "</div>"

    body = f"""{bar(home=True)}
<main class="wrap">
<header class="hero">
<div class="eyebrow">Getting started · Phone</div>
<h1>Listen on your phone</h1>
<p class="lede">Your Sub-box library is also a Subsonic music server, so any Subsonic app on your iPhone or Android phone can play it: your tracks, albums and playlists, streamed or downloaded for offline listening.</p>
<div class="note skip"><p><strong>Upload some music first.</strong> The phone app plays what’s already in your Sub-box library. If it’s empty, follow one of the <a href="{HOME}">computer guides</a> first.</p></div>
</header>

<section class="part" aria-labelledby="m1"><div class="part-head"><div class="eyebrow">Part 1 of 3</div><h2 id="m1">Install a music app</h2></div>
<p class="lede">Pick one. They all connect to Sub-box the same way.</p>
<div class="platform"><h3>iPhone and iPad</h3>{apps("ios")}</div>
<div class="platform"><h3>Android</h3>{apps("android")}</div>
<details><summary>Already have a different Subsonic app?</summary>
<p>Any app that says it works with Subsonic, OpenSubsonic or Navidrome will connect. Skip to Part 2.</p></details>
</section>

<section class="part" aria-labelledby="m2"><div class="part-head"><div class="eyebrow">Part 2 of 3</div><h2 id="m2">Find your server address</h2></div>
<p class="lede">Your address is your Sub-box username inside <span class="file">https://navidrome<i>username</i>.sub-box.net</span>.</p>
<div class="field" hidden><label for="nd-user">Your Sub-box username</label>
<input id="nd-user" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="e.g. djalex"></div>
<div class="cmd"><code id="nd-host" data-nd-host>https://navidrome<i>yourusername</i>.sub-box.net</code><button type="button" data-copy="nd-host">Copy</button></div>
</section>

<section class="part" aria-labelledby="m3"><div class="part-head"><div class="eyebrow">Part 3 of 3</div><h2 id="m3">Connect the app</h2></div>
<ol class="steps">
<li><p><strong>Open the app and add a server.</strong> It asks for one the first time it opens. If it asks what kind, choose <span class="quote">Navidrome</span> if it’s listed, otherwise <span class="quote">Subsonic</span>.</p></li>
<li><p><strong>Enter your server address</strong>, exactly as above: <span class="file" data-nd-host>https://navidrome<i>yourusername</i>.sub-box.net</span>. No port number, nothing after <span class="quote">.net</span>.</p></li>
<li><p><strong>Enter your username and password.</strong> They’re the ones you sign in to Sub-box with: <span class="quote" data-nd-user>your Sub-box username</span> and your Sub-box password.</p></li>
<li><p><strong>Save, or tap Log in.</strong> The app loads your library. A big library can take a minute the first time.</p></li>
</ol>
<details><summary>Where to find it in each app</summary>
<p><strong>Amperfy:</strong> the login screen opens by itself. Fill in Server URL, Username and Password, then tap Login.</p>
<p><strong>substreamer:</strong> on first launch, add a server: give it any name (“Sub-box”), then the address, username and password.</p>
<p><strong>play:Sub:</strong> open Settings, then the server settings, and enter the address, username and password.</p>
<p><strong>Symfonium:</strong> on first launch, add a media provider, choose Subsonic (or Navidrome), then the address, username and password.</p></details>
</section>

<section class="part" aria-labelledby="m4"><div class="part-head"><div class="eyebrow">Good to know</div><h2 id="m4">What you’ll see on your phone</h2></div>
<ul class="lede" style="margin:0;padding-left:20px;display:grid;gap:6px">
<li>Playlists inside folders show their folder in the name, like <span class="quote">Gigs / Warm Up</span>.</li>
<li>Cue points, loops and beat grids stay in Sub-box and your DJ software. Phone apps just play the tracks.</li>
<li>Music you upload later shows up once Sub-box has finished importing it. If it doesn’t appear, refresh the library in the app’s settings.</li>
<li>Stars and ratings you give in the app are saved to your Sub-box library.</li>
</ul></section>

<section class="part" aria-labelledby="m5"><div class="part-head"><div class="eyebrow">If something goes wrong</div><h2 id="m5">Common problems</h2></div>
<div>
<details><summary>It can’t reach the server</summary>
<p>Check the address starts with <span class="quote">https://</span>, has your username straight after <span class="quote">navidrome</span> with no space or dot, and ends at <span class="quote">.sub-box.net</span>. Some apps add a port number such as <span class="quote">:4533</span> by themselves: remove it.</p></details>
<details><summary>It says the username or password is wrong</summary>
<p>Use the same username and password as the Sub-box app. If you can sign in there but not on your phone, ask us on <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>.</p></details>
<details><summary>It connects but the library is empty</summary>
<p>Sign in to the Sub-box app and check your tracks are under <span class="quote">Library</span>. If they are, refresh the library in the phone app’s settings.</p></details>
</div></section>
<footer>Stuck? Ask on the Sub-box <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>.</footer>
</main>
{COPY_JS}
{PHONE_JS}"""
    return (HEAD.replace("{title}", "Sub-box on Your Phone")
            .replace("{desc}", "Play your Sub-box library on an iPhone or Android phone with a Subsonic app.")), body


def chooser():
    def on(o):
        return "a Mac" if o == "mac" else "Windows"
    start = "".join(
        f'<a class="card" href="{GUIDES}{page_name(o, "quick-start")}"><b>Quick start on {OS_NAME[o]}</b>'
        f'<span>Install on {on(o)}, then drag a few tracks into the app to try it. No DJ software needed.</span></a>'
        for o in ("mac", "windows"))
    dj = "".join(
        f'<a class="card" href="{GUIDES}{page_name(o, s)}"><b>{SW_NAME[s]} on {OS_NAME[o]}</b>'
        f'<span>Install on {on(o)}, then upload your {SW_NAME[s]} '
        f'{"playlists" if s == "rekordbox" else "crates"} with their cue points.</span></a>'
        for s in ("rekordbox", "serato") for o in ("mac", "windows"))
    body = f"""{bar()}
<main class="wrap">
<header class="hero">
<div class="eyebrow">Getting started</div>
<h1>Get your music onto Sub-box</h1>
<p class="lede">Two ways in: drag a few tracks into the app to try it, or go straight to your Rekordbox or Serato library and bring its playlists and cue points with it. Each guide takes you from downloading the app to hearing your music in Sub-box, in about ten minutes plus upload time.</p>
<p class="lede">New to Sub-box? <a href="overview.html">See what it does</a>.</p>
</header>
<section class="part" aria-labelledby="c1"><div class="part-head"><div class="eyebrow">Try it first</div><h2 id="c1">Drop in a few tracks</h2></div>
<div class="choose">{start}</div></section>
<section class="part" aria-labelledby="c2"><div class="part-head"><div class="eyebrow">Use Rekordbox or Serato?</div><h2 id="c2">Bring your playlists and cue points</h2></div>
<p class="lede">Already did the quick start? You don’t install Sub-box twice: each guide lets you skip straight to uploading your library.</p>
<div class="choose">{dj}</div></section>
<section class="part" aria-labelledby="c3"><div class="part-head"><div class="eyebrow">Music already uploaded?</div><h2 id="c3">Listen on your phone</h2></div>
<div class="choose"><a class="card" href="{GUIDES}phone.html"><b>iPhone or Android</b><span>Install a free Subsonic app and connect it to your Sub-box library, to stream or download your playlists.</span></a></div></section>
<section class="part" aria-labelledby="c4"><div class="part-head"><div class="eyebrow">Already set up?</div><h2 id="c4">Go further</h2></div>
<div class="choose"><a class="card" href="{HUB}"><b>Feature guides</b><span>Find covers for tracks with missing artwork, check the beat grids Sub-box fixed, and more.</span></a></div></section>
<footer>Stuck? Ask on the Sub-box <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>.</footer>
</main>"""
    return HEAD.replace("{title}", "Sub-box Getting Started").replace("{desc}", "Install Sub-box and drag in a few tracks to try it, or upload your Rekordbox or Serato library."), body


# Feature icons: 24-unit stroke drawings, coloured by the .feat tile.
ICON = {k: f'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{d}</svg>'
        for k, d in {
            "wave": '<path d="M3 12h1M6 9v6M9 6v12M12 9v6M15 4v16M18 8v8M21 12h0"/>',
            "history": '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
            "export": '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19h16"/>',
            "undo": '<path d="M4 7h11a5 5 0 0 1 0 10H8"/><path d="m8 3-4 4 4 4"/>',
            "devices": '<rect x="2" y="5" width="13" height="10" rx="1.5"/><path d="M6 19h5"/><rect x="17" y="8" width="5" height="11" rx="1"/>',
            "shield": '<path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
            "swap": '<path d="M4 8h14l-4-4"/><path d="M20 16H6l4 4"/>',
            "phone": '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
            "bookmark": '<path d="M6 3h12v18l-6-4-6 4z"/>',
            "columns": '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9h18M9 9v11M15 9v11"/>',
            "cues": '<path d="M6 21V4"/><path d="M6 4h11l-3 4 3 4H6"/>',
            "chat": '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
            "grid": '<path d="M4 4v16M9 4v16M14 4v16M19 4v16"/><path d="M2 12h20" opacity=".5"/>',
            "image": '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
        }.items()}


CHEVRON = ('<svg class="chev" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" '
           'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>')


def overview(setup_href):
    # Each feature: (icon, title, one-line summary shown closed, bullets shown open).
    def feats(items):
        return '<div class="feats">' + "".join(
            f'<details class="feat"><summary>{ICON[icon]}<b>{title}</b><span>{hook}</span>{CHEVRON}</summary>'
            f'<ul>{"".join(f"<li>{b}</li>" for b in bullets)}</ul></details>'
            for icon, title, hook, bullets in items) + "</div>"

    def part(n, eyebrow, title, items, after=""):
        return (f'<section class="part" aria-labelledby="o{n}"><div class="part-head"><div class="eyebrow">{eyebrow}</div>'
                f'<h2 id="o{n}">{title}</h2></div>\n{feats(items)}{after}</section>\n')

    prep = part(1, "Prepare tracks", "Prep away from your DJ laptop", [
        ("wave", "Cues and loops on a full waveform", "Set hot cues and loops in the prep view.", [
            "The whole track at the top, a zoomed waveform with its beat grid below",
            "Double-click to set a hot cue, drag to move it",
            "Shift-drag to make a loop",
            "Name and colour each cue and loop",
            "Snap to the beat, the bar, or not at all",
        ]),
        ("history", "Every edit is a version", "Undo, redo or go back to any earlier version.", [
            "Every change to a track’s cues and loops is saved",
            "Undo and redo as you work",
            "Revert a track to any earlier version, including how it came in from Rekordbox or Serato",
        ]),
        ("cues", "Auto hot cues", "Auto cues listens to your tracks and marks the key moments.", [
            "Choose where you want cues: the start, the drop, or each time the beat comes back",
            "Run it on a track, a selection or a whole playlist, and see how many cues it will add first",
            "Cues you set yourself stay where they are, unless you choose to replace them",
            "If Sub-box isn’t sure about a spot, it leaves it empty",
            f'<a href="{GUIDES}auto-cues.html">How to set hot cues automatically</a>',
        ]),
        ("grid", "Beat grids checked for you", "Sub-box fixes grids that sit off the beat.", [
            "Every grid that comes in with your tracks is checked against the music",
            "Lines that sit early or late, the wrong tempo or a grid on the off-beat are fixed",
            "Tracks with no grid get one",
            "Hear the old and new grid with clicks, then keep or revert each fix",
            f'<a href="{GUIDES}grid-fixes.html">How to review grid fixes</a>',
        ]),
        ("export", "Take the work back into Rekordbox or Serato", "Your prep goes back with the playlist.", [
            "Download a playlist as a Rekordbox XML or as Serato crates",
            "Cues, loops and beat grids set in Sub-box go with it",
        ]),
    ])

    safe = part(2, "Keep it safe", "Nothing is lost by mistake", [
        ("undo", "Undo a delete", "Deleted playlists, folders and tracks can come back for 7 days.", [
            "Delete a playlist, a folder or a track and undo it for 7 days",
            "Until then it waits in <span class=\"quote\">Recently deleted</span>",
            "If importing your library again replaces a playlist, you can put the old one back",
        ]),
        ("devices", "Edit on more than one computer", "Conflicting changes are never quietly overwritten.", [
            "Change the same track on two devices and Sub-box asks which change to keep",
        ]),
        ("shield", "A copy that isn’t on your laptop", "A lost laptop doesn’t take your library with it.", [
            "Your music, playlists and prep live in Sub-box as well as on your DJ laptop",
        ]),
    ])

    library = part(3, "Your library", "One library, every format", [
        ("swap", "Rekordbox and Serato in one place", "Bring a library in from one, take it out as the other.", [
            "Serato in, Rekordbox out, or the other way round",
            "Playlists, crates and folders come across",
            "So do cue points, loops and beat grids",
        ]),
        ("phone", "Listen anywhere", "Desktop app, web browser or your phone.", [
            "Play your own playlists in the desktop app or a web browser",
            f'On your phone, use any Subsonic-compatible music app (<a href="{GUIDES}phone.html">how to set one up</a>)',
            "Rediscover tracks on the way to a gig",
        ]),
        ("bookmark", "Never lose a track you heard", "Keep a wishlist from links or a Google Sheet.", [
            "Paste a YouTube, SoundCloud or Bandcamp link to a track, playlist or album",
            "Sub-box adds it to your wishlist with the artist and title filled in",
            "Away from the app, jot tracks into a Google Sheet on your phone, even offline",
            "They join the same wishlist",
        ]),
        ("columns", "Your DJ data in the track list", "Sort by BPM, key and cues, as in your DJ software.", [
            "BPM, key (Camelot, musical or both) and cue counts as columns",
            "Sort your library the way you would in Rekordbox or Serato",
        ]),
        ("chat", "Ask your AI assistant", "Tell it the playlist you want, in your own words.", [
            "Connect an assistant such as Claude under Settings → General → AI agents",
            "It can search your tracks and make playlists",
            "It can’t delete anything, and you can undo what it makes",
            "It works from track details such as artist, genre and BPM, which are sent to the company that runs it",
            f'<a href="{GUIDES}ai-assistant.html">How to connect your assistant</a>',
        ]),
        ("image", "Find missing artwork", "Covers for tracks that have none, checked by you first.", [
            "Sub-box searches Deezer, iTunes and the Cover Art Archive for every track without a cover",
            "Check the matches on a page of covers, pick another or upload your own, then apply",
            "Set or replace any track’s or album’s cover by hand: upload, paste or drag in an image",
            "Every change can be undone",
            f'<a href="{GUIDES}artwork.html">How to fix your artwork</a>',
        ]),
    ])

    body = f"""{bar()}
<main class="wrap">
<header class="hero">
<div class="eyebrow">What is Sub-box</div>
<h1>Your DJ library, wherever you are</h1>
<p class="lede">A cloud copy of your music, with the playlists, cue points and beat grids you made in Rekordbox or Serato. Play and prep it anywhere, then take the work back to your DJ software.</p>
<p><a class="btn" href="{setup_href}">Get started</a><a class="btn alt" href="{HUB}">Feature guides</a></p>
</header>
<div class="feat-tools"><button type="button" id="feat-all" hidden>Expand all</button></div>
{prep}{safe}{library}<section class="part" aria-labelledby="o4"><div class="part-head"><div class="eyebrow">Try it</div><h2 id="o4">Start with a few tracks</h2></div>
<ul class="lede" style="margin:0;padding-left:20px;display:grid;gap:4px"><li>No Rekordbox or Serato needed: drag a few tracks into the app</li><li>Listen to them somewhere else</li><li>When you’re ready, bring in a playlist from your DJ software and prep one track’s cues</li></ul>
<div class="choose"><a class="card" href="{setup_href}"><b>Getting started guides</b><span>Install Sub-box on Mac or Windows and upload your first music, step by step.</span></a><a class="card" href="{DISCORD}" target="_blank" rel="noopener"><b>Ask on Discord</b><span>Questions, problems or ideas: talk to the people who build Sub-box.</span></a></div></section>
</main>
<script>
(() => {{
  const btn = document.getElementById("feat-all");
  const all = [...document.querySelectorAll("details.feat")];
  const sync = () => {{ btn.textContent = all.every(d => d.open) ? "Collapse all" : "Expand all"; }};
  btn.hidden = false;
  btn.addEventListener("click", () => {{ const open = !all.every(d => d.open); all.forEach(d => {{ d.open = open; }}); sync(); }});
  all.forEach(d => d.addEventListener("toggle", sync));
}})();
</script>"""
    return (HEAD.replace("{title}", "Sub-box Overview")
            .replace("{desc}", "What Sub-box does: prep cues and loops away from your DJ laptop, fix beat grids and missing artwork, undo deletes and edits, move between Rekordbox and Serato, and listen anywhere.")), body


def guides_hub():
    """The feature guides: what to do once music is in, kept off the onboarding chooser."""
    body = f"""{bar(home=True)}
<main class="wrap">
<header class="hero">
<div class="eyebrow">Go further</div>
<h1>Feature guides</h1>
<p class="lede">Once your music is in Sub-box, these guides show the tools for tidying and preparing it, one feature at a time.</p>
<p class="lede">Haven’t uploaded anything yet? Start with the <a href="{HOME}">getting started guides</a>.</p>
</header>
<section class="part" aria-labelledby="h1"><div class="part-head"><div class="eyebrow">Tidy your library</div><h2 id="h1">Artwork</h2></div>
<div class="choose"><a class="card" href="{GUIDES}artwork.html"><b>Fix your artwork</b><span>Find covers for tracks that have none and check them before they’re applied, or set any track’s or album’s cover yourself.</span></a></div></section>
<section class="part" aria-labelledby="h2"><div class="part-head"><div class="eyebrow">Prepare tracks</div><h2 id="h2">Beat grids</h2></div>
<div class="choose"><a class="card" href="{GUIDES}grid-fixes.html"><b>Review grid fixes</b><span>See the beat grids Sub-box fixed or added, hear the old and new grid, and keep or revert each one.</span></a></div></section>
<section class="part" aria-labelledby="h3"><div class="part-head"><div class="eyebrow">Prepare tracks</div><h2 id="h3">Hot cues</h2></div>
<div class="choose"><a class="card" href="{GUIDES}auto-cues.html"><b>Set hot cues automatically</b><span>Have Sub-box listen to your tracks and set cues at the start, the drop and more, then check them or take them back.</span></a></div></section>
<section class="part" aria-labelledby="h4"><div class="part-head"><div class="eyebrow">Find music and make playlists</div><h2 id="h4">AI assistant</h2></div>
<div class="choose"><a class="card" href="{GUIDES}ai-assistant.html"><b>Ask your AI assistant</b><span>Connect Claude to your library and ask for the playlist you want in your own words.</span></a></div></section>
<footer>Stuck, or want a guide for something else? Ask on the Sub-box <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>.</footer>
</main>"""
    return (HEAD.replace("{title}", "Sub-box Feature Guides")
            .replace("{desc}", "Step-by-step guides to Sub-box's tools: fix missing artwork, review beat grid fixes, set hot cues automatically, connect an AI assistant.")), body


def artwork():
    body = f"""{bar(home=True)}
<main class="wrap">
<header class="hero">
<div class="eyebrow">Feature guide · Artwork</div>
<h1>Fix your artwork</h1>
<p class="lede">Sub-box can look up covers for the tracks in your library that have none, and lets you check every match before it’s applied. You can also set or replace any track’s or album’s cover by hand. Every change can be undone.</p>
<div class="note skip"><p><strong>Works in the desktop app and the web player.</strong> Not seeing <span class="quote">Health</span> in the sidebar? Update the desktop app, or reload the web player. Other guides: <a href="{HUB}">feature guides</a>.</p></div>
</header>

<section class="part" aria-labelledby="a1"><div class="part-head"><div class="eyebrow">Part 1 of 4</div><h2 id="a1">Search for missing covers</h2></div>
<ol class="steps">
<li><p><strong>Open {ui("Health")} in the sidebar</strong>, in the library list. The <span class="quote">Missing artwork</span> row shows how many of your tracks have no cover.</p></li>
<li><p><strong>Click {ui("Find artwork")}.</strong> Sub-box looks up every track without a cover on Deezer, iTunes and the Cover Art Archive. The row shows its progress; you can leave the page while it runs.</p>
<p>When it’s done, it tells you how many matches are high, medium and low confidence, and how many tracks it found nothing for.</p></li>
<li><p><strong>Click {ui("Review")}</strong> to check the matches. The number on it, and on <span class="quote">Health</span> in the sidebar, is how many are waiting for you.</p></li>
</ol>
<details><summary>Set covers automatically instead</summary>
<p>Turn on <span class="quote">Set high-confidence covers automatically</span> on the same row, then search. Sub-box applies only the high-confidence matches, to tracks that still have no cover, and leaves the rest for you to review. Each one can be undone from the track’s artwork history. It’s off unless you turn it on.</p></details>
</section>

<section class="part" aria-labelledby="a2"><div class="part-head"><div class="eyebrow">Part 2 of 4</div><h2 id="a2">Review and apply</h2></div>
<p class="lede">Each tile is the cover Sub-box would use, with the track’s own artist and title, its original filename, where the cover came from, a confidence badge and why it matched (for example <span class="quote">artist matches · title 92%</span>).</p>
<ol class="steps">
<li><p><strong>Check each cover</strong> on the page. For one that’s wrong:</p>
<ul><li>use the arrows on the tile to see the next match</li>
<li>click {ui("Upload")} to use your own image instead</li>
<li>click {ui("Ignore")} to leave the track as it is. It won’t be suggested again; {ui("Undo ignore")} brings it back.</li></ul></li>
<li><p><strong>Click {ui("Apply")} at the top of the page.</strong> It applies the page’s high and medium matches, apart from the tracks you ignored or uploaded your own cover for.</p>
<p>A low match is never applied with the page: if it’s right, click {ui("Apply")} on its own tile.</p></li>
<li><p><strong>Changed your mind?</strong> Click {ui("Undo")} in the message that appears. It puts back every cover the page changed.</p></li>
<li><p><strong>Go to the next page.</strong> There are 25 tracks a page. Use <span class="quote">Confidence</span> at the top to show only, say, the high matches, or only the tracks with no match.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="a3"><div class="part-head"><div class="eyebrow">Part 3 of 4</div><h2 id="a3">Set a cover by hand</h2></div>
<ol class="steps">
<li><p><strong>Right-click a track and choose {menu("Get Info")}.</strong> The artwork section at the top shows the current cover and where it came from.</p></li>
<li><p><strong>Choose a new image</strong>, any of these ways. It’s saved straight away.</p>
<ul><li>{ui("Upload…")} picks an image file</li>
<li>{ui("Paste")}, or Ctrl/Cmd+V, uses an image or an image link you copied</li>
<li>{ui("From URL")} takes a link to an image</li>
<li>drag an image onto the cover, from a folder or straight from a web page</li></ul>
<p>Images must be JPEG or PNG, up to 5 MB.</p></li>
<li><p><strong>Or click {ui("Find artwork")}</strong> to search for this track alone, then {ui("Use this")} on the cover you want. This is how to replace a cover a track already has: the search on <span class="quote">Health</span> only looks at tracks with none.</p></li>
<li><p><strong>{ui("Remove")}</strong> takes the cover off the track.</p></li>
</ol>
<details><summary>A whole album, or several tracks at once</summary>
<p><strong>An album:</strong> right-click it and choose {menu("Set album artwork…")}. Pick one image, then click <span class="quote">Set on N tracks</span>. Every track on the album gets it, and an {ui("Undo")} button appears afterwards.</p>
<p><strong>Any tracks:</strong> select them in a track list, right-click and choose {menu("Set artwork…")} to give them all one image, or {menu("Find artwork")} to search for each of them and then review the matches as in Part 2.</p></details>
</section>

<section class="part" aria-labelledby="a4"><div class="part-head"><div class="eyebrow">Part 4 of 4</div><h2 id="a4">Undo a change</h2></div>
<ol class="steps">
<li><p><strong>Open {menu("Get Info")} on the track.</strong> Under <span class="quote">History</span>, every change to its cover is listed with the cover before and after, where it came from and when.</p></li>
<li><p><strong>Click {ui("Revert")}</strong> on the latest change to put the old cover back. Only the latest change can be reverted, so to go back further, revert one at a time.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="a5"><div class="part-head"><div class="eyebrow">Good to know</div><h2 id="a5">Where the new cover shows up</h2></div>
<ul class="lede" style="margin:0;padding-left:20px;display:grid;gap:6px">
<li>A new cover appears across the app in a few seconds.</li>
<li>It’s written into the track’s file in Sub-box, so phone apps show it too, and so does a copy you download afterwards.</li>
<li>Tracks already on your computer, and the covers Rekordbox or Serato show for them, aren’t changed.</li>
<li>Setting a cover replaces every picture stored in the file with that one front cover.</li>
</ul></section>

<section class="part" aria-labelledby="a6"><div class="part-head"><div class="eyebrow">If something goes wrong</div><h2 id="a6">Common problems</h2></div>
<div>
<details><summary>A track I wanted a new cover for wasn’t searched</summary>
<p>The search on <span class="quote">Health</span> skips tracks that already have a cover, and tracks you already have a match waiting for or ignored. Use {ui("Find artwork")} in the track’s {menu("Get Info")} instead.</p></details>
<details><summary>A right match wasn’t applied with the page</summary>
<p>It was a low-confidence match. Apply those from their own tile.</p></details>
<details><summary>It says “Couldn’t reach the artwork providers”</summary>
<p>Deezer, iTunes and the Cover Art Archive didn’t answer. Wait a minute and click <span class="quote">Search again</span>.</p></details>
<details><summary>It won’t take my image</summary>
<p>Only JPEG and PNG images up to 5 MB can be used. Save the image in one of those formats, or a smaller size, and try again.</p></details>
</div></section>
<footer>Stuck? Ask on the Sub-box <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>.</footer>
</main>"""
    return (HEAD.replace("{title}", "Fix Your Artwork in Sub-box")
            .replace("{desc}", "Find covers for tracks with missing artwork, review them before they're applied, and set or undo any track's cover.")), body


def grid_fixes():
    body = f"""{bar(home=True)}
<main class="wrap">
<header class="hero">
<div class="eyebrow">Feature guide · Beat grids</div>
<h1>Review grid fixes</h1>
<p class="lede">Sub-box checks the beat grid of every track you upload against the music, and fixes what’s wrong: lines that sit early or late, the wrong tempo, a grid on the off-beat. Tracks with no grid get one. Grid fixes lists every change, so you can hear it and keep or revert it.</p>
<div class="note skip"><p><strong>Grid fixes is part of DJ mode.</strong> Part 1 turns it on. Other guides: <a href="{HUB}">feature guides</a>.</p></div>
</header>

<section class="part" aria-labelledby="g1"><div class="part-head"><div class="eyebrow">Part 1 of 3</div><h2 id="g1">Open Grid fixes</h2></div>
<ol class="steps">
<li><p><strong>Turn on DJ mode</strong> in {menu("Settings", "General", "DJ mode")}. It shows cues, loops, beat grids and key on your tracks, and the tools to prepare them.</p></li>
<li><p><strong>Upload tracks</strong> as usual. Sub-box checks their grids after they’re imported.</p></li>
<li><p><strong>Open {ui("Grid Fixes")} in the sidebar</strong>, in the library list. It appears once Sub-box has checked some grids. The number on it is how many fixes are waiting for you to check.</p>
<p>While checks are still running the page shows <span class="quote">Checking grids</span> with a count. The top of the page sums it up: how many grids were checked, how many were fixed or already right, and how many tracks got a new grid.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="g2"><div class="part-head"><div class="eyebrow">Part 2 of 3</div><h2 id="g2">Check the bar-1 changes</h2></div>
<p class="lede">Most fixes are already applied and need nothing from you. A fix that moves bar 1 is the exception: Sub-box isn’t sure where the bar starts, so it asks you to listen. These are under <span class="quote">To check</span>.</p>
<ol class="steps">
<li><p><strong>Click {ui("Review")}</strong> on a track. It opens with the new grid drawn over the waveform, and the old grid in amber.</p></li>
<li><p><strong>Turn on the clicks.</strong> Set <span class="quote">Clicks on the grid</span> to <span class="quote">After</span> to hear the new grid, or <span class="quote">Before</span> to hear the old one.</p></li>
<li><p><strong>Play the start of a phrase or a drop.</strong> The high click should land on the first beat of the bar.</p></li>
<li><p><strong>Click {ui("Keep")}</strong> if it does, or {ui("Revert")} if it doesn’t.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="g3"><div class="part-head"><div class="eyebrow">Part 3 of 3</div><h2 id="g3">Go through the other fixes</h2></div>
<ol class="steps">
<li><p><strong>Use the tabs</strong> to see the rest: <span class="quote">Fixed</span> for grids Sub-box changed, <span class="quote">Added</span> for tracks that had no grid, <span class="quote">All</span> for everything. Each row says what changed, for example <span class="quote">Tempo 127.9 → 128 BPM</span> or <span class="quote">lines 20 ms earlier</span>.</p></li>
<li><p><strong>Hear any of them</strong> with {ui("Review")}, as in Part 2.</p></li>
<li><p><strong>{ui("Revert")} a fix you don’t want.</strong> The grid goes back to the one your DJ app had; a grid Sub-box added is cleared. {ui("Keep All")} and {ui("Revert All")} do the whole list at once.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="g4"><div class="part-head"><div class="eyebrow">Good to know</div><h2 id="g4">What Sub-box leaves alone</h2></div>
<ul class="lede" style="margin:0;padding-left:20px;display:grid;gap:6px">
<li>Tracks whose tempo changes, where one grid can’t fit, are left as they are. The summary counts them.</li>
<li>Your original grid is kept, so a fix can always be reverted later.</li>
<li>Fixed grids go with a playlist you download as a Rekordbox XML or Serato crates.</li>
</ul></section>
<footer>Think a fix is wrong? Tell us which track on the Sub-box <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>.</footer>
</main>"""
    return (HEAD.replace("{title}", "Review Grid Fixes in Sub-box")
            .replace("{desc}", "See the beat grids Sub-box fixed or added, hear the old and new grid, and keep or revert each fix.")), body


def auto_cues():
    body = f"""{bar(home=True)}
<main class="wrap">
<header class="hero">
<div class="eyebrow">Feature guide · Hot cues</div>
<h1>Set hot cues automatically</h1>
<p class="lede">Auto cues listens to your tracks and puts hot cues where you want them: the start, the drop, each time the beat comes back. You choose the tracks and see how many cues it will add before anything changes, and you can take them all back afterwards.</p>
<div class="note skip"><p><strong>Auto cues is part of DJ mode.</strong> Part 1 turns it on. Other guides: <a href="{HUB}">feature guides</a>.</p></div>
</header>

<section class="part" aria-labelledby="c1"><div class="part-head"><div class="eyebrow">Part 1 of 4</div><h2 id="c1">Add cues to your tracks</h2></div>
<ol class="steps">
<li><p><strong>Turn on DJ mode</strong> in {menu("Settings", "General", "DJ mode")}, if it isn’t on already.</p></li>
<li><p><strong>Right-click a playlist, or the tracks you’ve selected, and choose {menu("Auto cues…")}.</strong> Try it on two or three tracks first.</p></li>
<li><p><strong>Pick a recipe.</strong> A recipe is a list of cues and where each one goes. These come with Sub-box:</p>
<ul><li><span class="quote">Start and drop</span>: where the music starts, the drop, and 16 bars before the drop</li>
<li><span class="quote">Every time the beat comes in</span>: where the beat first arrives, then each time it returns after a break</li>
<li><span class="quote">Every section</span>: the places where the track clearly changes, up to eight</li>
<li><span class="quote">Around my drop</span>: 32 and 16 bars either side of a cue you’ve already named <span class="quote">Drop</span></li></ul></li>
<li><p><strong>Choose what happens to cues you already have.</strong></p>
<ul><li>{ui("Fill empty pads")} leaves your cues where they are and uses the free pads</li>
<li>{ui("Skip tracks with cues")} leaves those tracks alone</li>
<li>{ui("Replace")} overwrites the pads the recipe uses. A cue you already have at the same spot moves to the recipe’s pad</li></ul></li>
<li><p><strong>Read the summary, then click {ui("Add cues")}.</strong> It says how many cues will go on how many tracks, and why any are left out.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="c2"><div class="part-head"><div class="eyebrow">Part 2 of 4</div><h2 id="c2">Check them by ear</h2></div>
<p class="lede">Auto cues gives you a head start, not the final word. Play a few before you rely on them.</p>
<ol class="steps">
<li><p><strong>Right-click a track and choose {menu("Prep track")}</strong> to see the new cues on its waveform.</p></li>
<li><p><strong>Play each cue.</strong> Move, rename or delete any that aren’t where you’d put them, as you would a cue you set yourself.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="c3"><div class="part-head"><div class="eyebrow">Part 3 of 4</div><h2 id="c3">Make your own recipe</h2></div>
<ol class="steps">
<li><p><strong>Open {ui("Auto Cues")} in the sidebar</strong>, in the library list.</p></li>
<li><p><strong>Start from one that’s close.</strong> Choose it and click {ui("Copy to edit")}, or click {ui("New recipe")} to start from nothing.</p></li>
<li><p><strong>Set each cue</strong>: its pad, its name, and where it goes. For example, pad B, 16 bars before the drop. {ui("Add cue")} adds another. A line can be a loop instead of a cue.</p></li>
<li><p><strong>See it on a real track.</strong> Pick one under <span class="quote">Show it on</span>, and the cues move on its waveform as you edit. Nothing on this page changes your tracks.</p></li>
<li><p><strong>Click {ui("Save")}.</strong> Your recipe is now in the list when you choose {menu("Auto cues…")}.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="c4"><div class="part-head"><div class="eyebrow">Part 4 of 4</div><h2 id="c4">Take the cues back</h2></div>
<ol class="steps">
<li><p><strong>Straight away:</strong> click {ui("Undo")} in the message that appears when it finishes.</p></li>
<li><p><strong>Later:</strong> open {ui("Auto Cues")} in the sidebar and find the run under <span class="quote">Recent runs</span>, then click {ui("Undo")}. Any cues it replaced come back.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="c5"><div class="part-head"><div class="eyebrow">If something goes wrong</div><h2 id="c5">Common problems</h2></div>
<div>
<details><summary>Some tracks got fewer cues than others, or none</summary>
<p>When Sub-box isn’t sure where something is, it leaves the pad empty rather than guess. Not every track has a clear drop. The summary gives the reason before you add the cues.</p></details>
<details><summary>It says “subbox hasn’t listened to it yet”</summary>
<p>Sub-box listens to new tracks after you upload them, which can take a while for a big library. Try those tracks again later.</p></details>
<details><summary>It asks me to check the beat grid</summary>
<p>Cues are counted from the first bar, and Sub-box isn’t sure where that is on this track. Click {ui("Check the grid")}, listen, and press {ui("Keep")} if it’s right. Then run Auto cues again. <a href="grid-fixes.html">How to review grid fixes</a>.</p></details>
<details><summary>I can’t see Auto cues</summary>
<p>Check that DJ mode is on. If it is, update the desktop app, or reload the web player.</p></details>
</div></section>
<footer>Cues landing in the wrong place? Tell us which track on the Sub-box <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>.</footer>
</main>"""
    return (HEAD.replace("{title}", "Set Hot Cues Automatically in Sub-box")
            .replace("{desc}", "Have Sub-box listen to your tracks and set hot cues at the start, the drop and more, then check them or take them back.")), body


# Connecting is a pasted token until sign-in ships (subbox-workspace docs/design-mcp.md, stage 3);
# rewrite Part 1 then. Claude's steps are from claude.com/docs/connectors/custom/remote-mcp, read
# 2026-12-26. Its form adds "Bearer" itself, while the app's Copy button includes it. ChatGPT takes
# a sign-in only, not a token, so it can't connect yet.
def ai_assistant():
    body = f"""{bar(home=True)}
<main class="wrap">
<header class="hero">
<div class="eyebrow">Feature guide · AI assistant</div>
<h1>Ask your AI assistant</h1>
<p class="lede">Connect an assistant such as Claude to your library, then ask for what you want in your own words. It can search your tracks and make playlists. It can’t delete anything, and you can undo what it makes.</p>
<div class="note"><p><strong>What gets shared:</strong> track details such as titles, artists, genres and BPM are sent to the company that runs your assistant. Your music files aren’t.</p></div>
<div class="note skip"><p><strong>You need a Claude account.</strong> The free plan works, with one connector of your own at a time. ChatGPT can’t connect to Sub-box yet. Other guides: <a href="{HUB}">feature guides</a>.</p></div>
</header>

<section class="part" aria-labelledby="m1"><div class="part-head"><div class="eyebrow">Part 1 of 3</div><h2 id="m1">Connect Claude</h2></div>
<p class="lede">You do this once. You’ll copy two things from Sub-box into Claude, so keep both open.</p>
<ol class="steps">
<li><p><strong>In Sub-box, open {menu("Settings", "General")}</strong>, find <span class="quote">AI agents</span> and click {ui("Connect an agent")}.</p></li>
<li><p><strong>Give it a name</strong>, such as Claude, and choose what it can do: {ui("Read only")} to search, or {ui("Read, and make playlists")}. Click {ui("Create token")}.</p>
<p>Sub-box shows an address and a long code. Leave this open: the code isn’t shown again.</p></li>
<li><p><strong>In Claude, open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener">Connectors</a></strong> on your computer. Click {ui("Add")}, then {ui("Add custom connector")}.</p></li>
<li><p><strong>Paste the address</strong> from Sub-box, name it Sub-box, and click {ui("Continue")}.</p></li>
<li><p><strong>For the sign-in method, choose {ui("API key")}</strong> and paste the code. Delete the word <span class="quote">Bearer</span> and the space after it from the start. Under <span class="quote">Send as</span>, choose <span class="quote">Authorization: Bearer</span>, which puts that word back for you.</p></li>
<li><p><strong>Click {ui("Add")}.</strong> Then click {ui("Done")} in Sub-box.</p></li>
</ol>
<div class="note"><p><strong>Treat the code like a password.</strong> Anyone who has it can use your library. If you’ve shared it by mistake, click {ui("Disconnect")} next to its name in Sub-box and connect again.</p></div>
<details><summary>Claude at work, or a form that looks different</summary>
<p>On a Team or Enterprise plan, only an owner can add a connector, and everyone there would share your library. Use a personal account instead.</p>
<p>Claude’s form has more than one version. If yours has no <span class="quote">API key</span> choice, look for <span class="quote">Request headers</span> or <span class="quote">Add extra header</span>, choose <span class="quote">authorization</span>, and paste the whole code, this time with the word <span class="quote">Bearer</span>.</p></details>
</section>

<section class="part" aria-labelledby="m2"><div class="part-head"><div class="eyebrow">Part 2 of 3</div><h2 id="m2">Ask for something</h2></div>
<ol class="steps">
<li><p><strong>Start a chat in Claude.</strong> Click {ui("+")} by the message box, open <span class="quote">Connectors</span>, and check that Sub-box is on.</p></li>
<li><p><strong>Ask in your own words.</strong> For example:</p>
<ul><li>“Make me an hour-long warm-up playlist that starts slow and builds.”</li>
<li>“Find tracks like the ones in my Sunday playlist that aren’t in it already.”</li>
<li>“What have I added this month that mixes well with this track?”</li>
<li>“Which of my genres are spelt more than one way?”</li></ul></li>
<li><p><strong>Say yes when it asks to use Sub-box.</strong> Claude checks with you before it uses a connector.</p></li>
<li><p><strong>Find the new playlist in Sub-box</strong>, with your others. Listen to it, change it, and download it for Rekordbox or Serato like any playlist.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="m3"><div class="part-head"><div class="eyebrow">Part 3 of 3</div><h2 id="m3">Undo a change, or disconnect</h2></div>
<ol class="steps">
<li><p><strong>Open {menu("Settings", "General")}</strong> in Sub-box and find <span class="quote">AI agents</span>. <span class="quote">What agents changed</span> lists the latest playlists your assistant made or added to.</p></li>
<li><p><strong>Click {ui("Undo")}</strong> next to one to take it back. If you’ve changed that playlist since, Sub-box leaves it alone.</p></li>
<li><p><strong>Click {ui("Disconnect")}</strong> next to the assistant’s name to stop it reaching your library, straight away.</p></li>
</ol>
</section>

<section class="part" aria-labelledby="m4"><div class="part-head"><div class="eyebrow">Good to know</div><h2 id="m4">What it can and can’t do</h2></div>
<ul class="lede" style="margin:0;padding-left:20px;display:grid;gap:6px">
<li>It can’t hear your music. It goes by artist, genre, BPM, key, rating and your playlists, plus what it knows about the artists.</li>
<li>It knows what you’ve played in Sub-box, not what you’ve played in Rekordbox or Serato.</li>
<li>It can’t change tags or set cues. For cues, use <a href="auto-cues.html">Auto cues</a>.</li>
<li>Tracks with no genre or BPM are harder for it to find.</li>
<li>It can get things wrong, so check a playlist before you play it out.</li>
</ul></section>

<section class="part" aria-labelledby="m5"><div class="part-head"><div class="eyebrow">If something goes wrong</div><h2 id="m5">Common problems</h2></div>
<div>
<details><summary>Claude can’t connect to Sub-box</summary>
<p>It’s most likely the code. Remove the connector in Claude, click {ui("Disconnect")} in Sub-box, and start Part 1 again. Check that the word <span class="quote">Bearer</span> isn’t in there twice.</p></details>
<details><summary>Claude answers without looking at my library</summary>
<p>Check that Sub-box is on under {ui("+")} in that chat, then ask again and mention Sub-box by name.</p></details>
<details><summary>It can search but won’t make a playlist</summary>
<p>It was connected as <span class="quote">Read only</span>. Disconnect it, then connect again with <span class="quote">Read, and make playlists</span>.</p></details>
<details><summary>It can’t find a track I just added</summary>
<p>Wait five minutes and ask again.</p></details>
</div></section>
<footer>Stuck, or made something good? Tell us on the Sub-box <a href="{DISCORD}" target="_blank" rel="noopener">Discord</a>.</footer>
</main>"""
    return (HEAD.replace("{title}", "Connect Your AI Assistant to Sub-box")
            .replace("{desc}", "Connect Claude to your Sub-box library, ask for playlists in your own words, and undo or disconnect at any time.")), body


def full_doc(head, body):
    return f'<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n{head}\n</head>\n<body>\n{body}\n</body>\n</html>\n'


USED = ({"landing", "login"} | {f"{p}-{n}" for p in ("rb", "se") for n in ("start", "preview", "done", "playlist")}
        | {"rb-export", "rb-settings", "se-settings", "wa-ready"} | {f"dz-{n}" for n in ("start", "done", "library")})

VIEWPORT_META = '<meta name="claude:viewport-fit-sides" content="cover">\n'


def write(target, chooser_path, guide_dir):
    """Write the chooser and the overview to <target>/, the guides plus img/ to <target>/<guide_dir>."""
    global HOME, GUIDES
    d = OUT / target
    g = d / guide_dir
    (g / "img").mkdir(parents=True, exist_ok=True)
    for png in IMG.glob("*.png"):
        if png.stem in USED:
            shutil.copy2(png, g / "img" / png.name)
    global HUB
    HOME = "../" + chooser_path if guide_dir else chooser_path
    GUIDES = guide_dir + "/" if guide_dir else ""
    meta = VIEWPORT_META if target == "artifact" else ""
    head, body = chooser()
    head = head.replace("{viewport_meta}", meta)
    (d / chooser_path).write_text(full_doc(head, body) if target != "artifact" else f"{head}\n{body}\n")
    for o in ("mac", "windows"):
        for s in SOFTWARE:
            head, body = guide(o, s)
            (g / page_name(o, s)).write_text(full_doc(head.replace("{viewport_meta}", meta), body))
    head, body = phone()
    (g / "phone.html").write_text(full_doc(head.replace("{viewport_meta}", meta), body))
    head, body = overview(chooser_path)
    (d / "overview.html").write_text(full_doc(head.replace("{viewport_meta}", meta), body))
    # The hub sits beside the chooser: guides.html from there, ../guides.html from a guide.
    # It links to the chooser and the guides from the chooser's folder, as the chooser does.
    HUB, guide_home, HOME = "guides.html", HOME, chooser_path
    head, body = guides_hub()
    (d / "guides.html").write_text(full_doc(head.replace("{viewport_meta}", meta), body))
    HOME = guide_home
    HUB = ("../" if guide_dir else "") + "guides.html"
    for name, build in (("artwork.html", artwork), ("grid-fixes.html", grid_fixes),
                        ("auto-cues.html", auto_cues), ("ai-assistant.html", ai_assistant)):
        head, body = build()
        (g / name).write_text(full_doc(head.replace("{viewport_meta}", meta), body))
    HUB = "guides.html"


write("site", "index.html", "")
write("artifact", "index.html", "")
# www.sub-box.net: copy app/ into subbox-app's src/renderer/public/ (setup.html, overview.html,
# guides.html + setup/).
write("app", "setup.html", "setup")
print("built", OUT)
