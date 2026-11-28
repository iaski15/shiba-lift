# 🐕 Shiba Lift

A cute workout tracker with real progressive overload.

## Build the app (Android APK)
Shiba Lift is a standalone app. It doesn't need Expo Go or a running dev server.

Requirements: Node, JDK 17 or 21, and the Android SDK (`ANDROID_HOME`).
```
npm install
npm run build:apk
```
The APK is copied to `release/ShibaLift.apk`. The script finds the Android SDK and a JDK 17/21 itself; set `ANDROID_HOME` / `JAVA_HOME` if they're somewhere unusual. Copy it to your phone and open it to install (allow "install unknown apps" once).

> The release APK is signed with the debug key, which is fine for installing on your own phones. Publishing to the Play Store needs a real upload key (EAS or a Gradle signing config).

`android/` is generated from `app.json` (`npx expo prebuild`), so don't edit it by hand. Icons come from `node scripts/make-icons.js`.

## Develop
```
npm run android    # builds a debug app on a connected phone/emulator, then live-reloads your edits
```

## Turn on the social feed (optional)
Workout tracking works fully offline without this. To turn on the feed:
1. Create a free project at supabase.com.
2. Open **SQL Editor**, paste in `supabase/schema.sql` and run it.
3. Go to **Authentication → Sign In / Providers → Email** and turn off "Confirm email" if you want instant sign-up.
4. Copy `.env.example` to `.env` and fill in the **Project URL** and the **Publishable key** (`sb_publishable_…`; older projects call it the anon key). You'll find both under **Project Settings → API Keys** (the URL is also on the project's home page). Never use the secret / service_role key here: it ends up inside the app.
5. Rebuild the app (`npm run build:apk`). The keys are baked in at build time.

## How progression works
Each exercise has its own rule: **go up in weight when every set hits X reps**, **then start again at Y reps**, and **add Z kg** (default 12 / 8 / +2.5 kg).
- **Me → ⚙️ Progression settings** sets the default for every exercise, or only for new ones (custom, imported, synced).
- To change one lift, tap its "8–12 reps · +2.5 kg ✎" line during a workout (suggestions update straight away), or tap it in the Exercises tab.
- Same number twice (e.g. 5 and 5) = straight sets like 5×5: add weight every time you get all your reps.
- If you hit the top of the range on every working set, the next workout suggests +increment at the bottom of the range.
- Otherwise it suggests the same weight with +1 rep per set.

**Warm-up sets:** tap a set's number and choose **Mark as warm-up** (it shows as **W**). Warm-ups never count toward progression suggestions or PRs, and next time they come back first with the same weight. Hevy warm-ups (CSV or sync) come in flagged too.

**Estimated 1RM** is the average of 7 standard formulas (Epley, Brzycki, Lander, Lombardi, Mayhew, O'Conner, Wathan), which evens out the bias each one has. Only sets of 1–12 reps give an estimate; past 12 reps they all get unreliable, so a 20-rep set can be a reps PR but never an e1RM PR.

Suggestions appear as grey placeholders. Tapping ✓ on an empty set uses the suggestion.

The rest timer also sends a "rest over" notification, so you hear about it with the app in the background. It plays a soft chime (`assets/sounds/rest.wav`, regenerate with `node scripts/make-sound.js`) and uses an exact alarm so it isn't delayed.

Set `REST_SECONDS` in `src/app/active.tsx` to change the rest timer.

## Routines & supersets
On the Workout tab, use **+ New routine** to build your Push / Pull / Legs: set the exercises, the number of sets, and the order (↑).
- Tap **🔗 Superset** to link an exercise with the next one. Mid-superset the rest timer doesn't start, so you go straight to the next exercise. Rest starts after the last exercise in the group.
- Tap a routine to start it. **💾 Save as routine** or **Update routine** on the workout screen saves your changes back to it.
- The rest timer defaults to 2:00 (`REST_SECONDS` in `src/app/active.tsx`).

## Sync with Hevy (Hevy Pro)
1. Get your API key at **hevy.com/settings?developer**.
2. In Shiba Lift, open **Me → Connect Hevy**, paste the key and tap **Connect & sync**. The key is stored in the phone's secure storage.
- The first sync pulls your whole Hevy history. After that it syncs automatically every time the app opens, or tap **🔄 Sync now**.
- Workouts you edit or delete in Hevy are updated or removed here too. A workout you imported earlier from CSV is replaced by its synced copy, so nothing is doubled.
- Hevy's API has no friends or followers, so the social side stays in Shiba Lift.
- Hevy's workout *count* can be one or two higher than the workouts its API actually lists (e.g. deleted or in-progress ones); the sync checks against the list.

## Watch app (Galaxy Watch / Wear OS)
Follow your workout from the watch: current set with −/+ for weight and reps, ✓ to log it, the rest countdown (buzzes when it's over, −15/+15/Skip), every set of every exercise, and Finish. With no workout going you can start an empty one or a routine. The phone app runs the workout: taps on the watch go through the same code as taps on the phone (PRs, rest timer, Hevy post), so the two always agree.

`npm run build:apk` also builds `release/ShibaLift-Watch.apk` (source in `wear/`). Install it on the watch once, over Wi-Fi:
1. Install the new `release/ShibaLift.apk` on the phone (the watch only talks to a phone app with the same signing key).
2. On the watch: **Settings → About watch → Software information**, tap **Software version** 5 times. Then **Settings → Developer options**: turn on **ADB debugging** and **Wireless debugging** (watch and PC on the same Wi-Fi).
3. In **Wireless debugging → Pair new device**, then on the PC:
```
adb pair <ip>:<pairing port>      # enter the code shown on the watch
adb connect <ip>:<port>           # the port on the Wireless debugging screen (not the pairing one)
adb -s <ip>:<port> install -r release/ShibaLift-Watch.apk
```
`adb` is in the Android SDK's `platform-tools` folder. Afterwards you can turn Wireless debugging off again.

- During a workout the phone shows a quiet "Workout in progress" notification: it keeps the app running in the background (so Samsung's battery saver doesn't close it) and the watch stays in live sync. It goes away when you finish or discard. On the watch, the workout shows as an ongoing activity on the watch face: tap it to jump back into Shiba Lift (allow notifications on the watch the first time you open the app).
- The watch keeps queued taps when the connection drops or the phone app is closed. It sends them in order once the phone is available, and clears each tap after the phone saves it. Update both apps to use this sync behavior.
- The rest-over notification from the phone also shows on the watch.

## Import from Hevy (CSV, no Pro needed)
1. In Hevy, go to **Profile → ⚙️ Settings → Export & Import Data → Export Workouts**. You get a `.csv` file.
2. Put the file on your phone, open the **Me** tab and tap **📥 Import Hevy workouts (CSV)**.
- Hevy exercise names that aren't in the library are added as custom ⭐ exercises with the same name. Keep using those so your history and progression carry over.
- Cardio and timed sets (no reps) are skipped. `weight_lbs` exports are converted to kg.
- Importing the same file again skips workouts that are already there, so it's safe to re-import a newer export.

## Checks
```
npm test          # progression + PR logic
npx tsc --noEmit
npx expo lint
```

The exercise library comes from [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain).
