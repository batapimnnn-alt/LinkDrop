#!/usr/bin/env node
// Creates the Android project (first run), applies LinkDrop's native tweaks, syncs the app, and optionally builds the APK.
//   node scripts/setup-android.js            -> set up only
//   node scripts/setup-android.js --build    -> set up + build dist/LinkDrop.apk
'use strict';
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const root = path.join(__dirname, '..');
process.chdir(root);
const run = (c, o) => execSync(c, { stdio: 'inherit', ...o });

if (!fs.existsSync('android')) run('npx cap add android');

// 1) manifest: allow plain http to your PC on the local network, and let downloads save on older Android
const mf = 'android/app/src/main/AndroidManifest.xml';
let x = fs.readFileSync(mf, 'utf8');
if (!x.includes('usesCleartextTraffic')) x = x.replace('<application', '<application android:usesCleartextTraffic="true"');
if (!x.includes('WRITE_EXTERNAL_STORAGE')) x = x.replace('</manifest>', '    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />\n</manifest>');
fs.writeFileSync(mf, x);

// 2) MainActivity: make file downloads from the PC work (WebViews ignore them by default)
const javaDir = 'android/app/src/main/java/com/linkdrop/app';
fs.mkdirSync(javaDir, { recursive: true });
fs.writeFileSync(path.join(javaDir, 'MainActivity.java'), `package com.linkdrop.app;

import android.app.DownloadManager;
import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.Toast;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView wv = getBridge().getWebView();
        wv.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            try {
                String name = URLUtil.guessFileName(url, contentDisposition, mimeType);
                DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null) r.addRequestHeader("Cookie", cookie);
                if (userAgent != null) r.addRequestHeader("User-Agent", userAgent);
                if (mimeType != null) r.setMimeType(mimeType);
                r.setTitle(name);
                r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                dm.enqueue(r);
                Toast.makeText(MainActivity.this, "Downloading " + name + " to Downloads", Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(MainActivity.this, "Download failed", Toast.LENGTH_SHORT).show();
            }
        });
    }
}
`);

// 3) icon (best effort)
try {
  if (fs.existsSync('icon.png')) {
    fs.mkdirSync('assets', { recursive: true });
    fs.copyFileSync('icon.png', 'assets/icon.png');
    run('npx capacitor-assets generate --android --iconBackgroundColor "#0f1115" --iconBackgroundColorDark "#0f1115" --splashBackgroundColor "#0f1115" --splashBackgroundColorDark "#0f1115"');
  }
} catch (e) { console.log('(skipped icon generation: ' + e.message + ')'); }

// 4) copy www + plugins into the Android project
run('npx cap sync android');

// 5) build
if (process.argv.includes('--build')) {
  const win = process.platform === 'win32';
  run(win ? 'gradlew.bat assembleDebug' : './gradlew assembleDebug', { cwd: path.join(root, 'android') });
  const apk = path.join('android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  fs.mkdirSync('dist', { recursive: true });
  fs.copyFileSync(apk, path.join('dist', 'LinkDrop.apk'));
  console.log('\nDone: ' + path.join(root, 'dist', 'LinkDrop.apk'));
}
