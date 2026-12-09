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
