# LinkDrop

Share files, text and your PC screen between your PC and phone, see your PC's CPU/RAM live on your phone, and (optionally) control the PC from your phone.

- **PC app** (Windows): `LinkDrop-Setup.exe` or `LinkDrop-Portable.exe`
- **Phone app** (Android): `LinkDrop.apk`

Neither app needs Node.js (or anything else) installed. The PC app has its runtime built in. Node is only used by the *builder*, and GitHub does that for you.

## Get the apps (no Node, Java or Android Studio on your computer)
1. Make a free GitHub account and a **new repository** (any name, Public or Private).
2. Unzip this project, then on the repo page choose **Add file > Upload files** and drag in **everything inside the folder** (keep the folders `core`, `desktop`, `ui`, `build`, `mobile`, `.github`). Click **Commit changes**.
   - If the `.github` folder didn't upload (some computers hide it): **Add file > Create new file**, type `.github/workflows/build.yml` as the name, paste in the contents of that file, commit.
3. Open the **Actions** tab. The **Build apps** run starts by itself (or pick **Build apps > Run workflow**). It takes about 5 to 10 minutes.
4. Open the finished run, scroll to **Artifacts**, download **LinkDrop-Windows** (the two exe files) and **LinkDrop-Android** (the apk). Each downloads as a zip, so unzip it first.
5. PC: run `LinkDrop-Setup.exe` (or the Portable one). Phone: copy `LinkDrop.apk` over and open it (allow "install unknown apps" when asked).

### Building on your own computer instead (this part does need Node)
**PC app** (needs [Node.js](https://nodejs.org)):
```
npm install
npm start          # run it right now
npm run dist       # builds dist/LinkDrop-Setup.exe and dist/LinkDrop-Portable.exe
```
**Android app** (needs Node.js, JDK 17 and the Android SDK from Android Studio):
```
cd mobile
npm install
npm run apk        # builds mobile/dist/LinkDrop.apk
```

## Using it
1. Open LinkDrop on the PC. It shows an address and a PIN under **Connect your phone**.
2. Open the phone app, tap **Find my PC on Wi-Fi** (or type the address), enter the PIN. Both must be on the same Wi-Fi.
3. The phone remembers the PC and reconnects automatically. The PIN stays the same between restarts.

**Share tab:** send files either way (phone to PC, PC to phone), a shared text/links box, and the PC's live CPU and RAM meter at the top.

**Control the PC from your phone:**
1. On the PC, right-click the LinkDrop tray icon and tick **Let phone control this PC**, then click **Allow**.
2. On the PC, open the **Screen** tab and click **Share this screen** (the phone can only control what it can see).
3. On the phone, open the **Screen** tab. Drag to move the mouse, tap to click, two-finger tap to right-click, two-finger drag to scroll. Use the buttons and the text box to type.

## Notes
- First launch on Windows asks to allow LinkDrop through the firewall. Tap **Allow** (private networks), or the phone can't reach it.
- Remote control is **off** until you turn it on. Anyone with the PIN on your Wi-Fi could use it, so turn it off when you're done.
- Closing the window keeps LinkDrop running in the tray. Quit from the tray icon. Files you receive land in `Downloads/LinkDrop`.
- Everything stays on your local network. No accounts, no cloud. The connection is plain HTTP, so only use it on Wi-Fi you trust.
- No PC on the same Wi-Fi? Use a phone hotspot or something like Tailscale, then type the PC's address in the phone app.
- Not included: controlling the *phone* from the PC, and showing the phone's own CPU/RAM on the PC. See the notes in the chat for what those would need.
