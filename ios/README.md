# Duet for iPhone

A small native shell around the Duet page. It adds what a Home Screen web app cannot do:

- Voice mode keeps listening and talking while another app is on screen or the phone is locked.
- Voice mode shows on the Lock Screen and in the Dynamic Island, with a button to end it.
- The microphone is asked for once, not on every launch.

The page itself is loaded from your running `dsh web`, so changes to the web app need no rebuild of this app.

## Build

You need Xcode and [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`).

```sh
cd ios
cp Config/Local.example.xcconfig Config/Local.xcconfig   # then fill in your team ID and a bundle ID
xcodegen generate
open Duet.xcodeproj                                       # run on your phone from Xcode
```

Or from the command line, with the phone unlocked and connected:

```sh
xcodebuild -project Duet.xcodeproj -scheme Duet -destination 'generic/platform=iOS' -derivedDataPath build -allowProvisioningUpdates build
xcrun devicectl device install app --device <device id> build/Build/Products/Debug-iphoneos/Duet.app
```

A free Apple ID works; the app then has to be installed again every 7 days.

## First run

On your computer, open Duet, go to **Phone access** and choose **Show code to scan**, then scan it in the app. The code signs the phone in once and is not stored. You can also type the address, or paste the sign-in link `dsh web` prints.

## How it talks to the page

`web/src/shell.ts` is the page's side. The app sets `window.duetNative`, the page posts voice mode's state to the `duet` message handler, and the app sends a `duet:hangup` event when "End" is tapped on the Live Activity.

## Testing on a phone

`UITests/BackgroundVoiceTests.swift` starts voice mode on a real phone and then stays on screen, goes to the Home Screen, or locks the phone, one stage per run. Talk to the phone during the wait (or have the computer do it with `say`) and check the conversation for an answer.

```sh
TEST_RUNNER_DUET_LINK='<sign-in link>' TEST_RUNNER_DUET_STAGE=home \
  xcodebuild -project Duet.xcodeproj -scheme Duet -destination 'id=<device id>' -derivedDataPath build -allowProvisioningUpdates test
```

The test starts the app with `-duetDebug YES`, which records what the microphone and the page's audio did in `Documents/fault.log` inside the app. Copy it off with `xcrun devicectl device copy from --domain-type appDataContainer --domain-identifier <bundle id> --source Documents/fault.log ...`.

## Why it keeps working in the background

Two things, both needed. The app declares the `audio` background mode, so WebKit does not mute the microphone when the page is hidden. And the page sets `navigator.audioSession.type = 'play-and-record'` when voice mode starts (`web/src/voice.ts`); without it WebKit interrupts the page's `AudioContext` the moment the app leaves the screen, and nothing is heard or said until it comes back.

## What it does not do yet

- **Notifications.** The app shows none. A notification that arrives while an app is closed has to come through Apple's push service, and that needs the paid Apple Developer Program (US$99 a year); a free Apple ID cannot use it. Until then, keep Duet's Home Screen web app installed next to this one: web apps get push without a paid account, so it still tells you when a reply or a task is ready. Without the paid account this app could only notify while it is running (on screen, or in the background during voice mode).
- **Staying alive without voice mode.** iOS keeps the app running in the background only while voice mode holds the microphone. Otherwise it is frozen about half a minute after it leaves the screen, and catches up when you open it.
- **Changing the address.** Once the app has connected there is no screen to point it at another Duet. The address screen comes back only if the page cannot be opened or asks to sign in again (the sign-in lasts about 30 days). To switch sooner, delete the app and install it again.
- **Seven-day installs.** With a free Apple ID the app stops opening after 7 days and has to be installed again from Xcode. A paid account makes that a year. A free account also allows only 3 such apps on a phone at once.
- **iPhone only**, iOS 17 or later. The Dynamic Island needs an iPhone 14 Pro or newer; other phones show voice mode on the Lock Screen only.
- **Not checked on a phone yet:** scanning the code with the camera, and the End button on the Lock Screen and in the Dynamic Island. Listening and answering on the Home Screen and with the phone locked were checked on an iPhone 16 Pro.
