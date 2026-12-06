# Trivia Night Live

Party trivia for a big screen plus everyone's phones. Players open a link (or scan a QR code), type a nickname and play. **No accounts and no app to install.**

- The **big screen** (TV or laptop) shows the questions, pictures, sound clips, a countdown and the answers as they come in.
- **Phones** show four big colored answer buttons.
- **Scoring:** a correct answer earns 500 points plus up to 500 more for speed. Polls have no right answer, and everyone who votes gets 100 points.
- After each question the screen shows how many people chose each answer and who chose what. A leaderboard follows, and the game ends with a winner's podium.

You can run the game in one of two ways. Pick one.

---

## Option A: run it on your laptop (easiest, free, about 10 minutes)

Everyone has to be on **the same Wi-Fi** as the laptop.

1. **Install Node.js** (one time only). Go to https://nodejs.org, download the "LTS" version and install it with the normal installer.
2. **Unzip** this folder somewhere easy to find, such as your Desktop.
3. **Open a terminal in the folder.**
   - **Windows:** open the `trivia-night` folder, click the address bar, type `cmd` and press Enter.
   - **Mac:** open Terminal, type `cd ` (with a space after it), drag the `trivia-night` folder into the window and press Enter.
4. **Start the game** by typing `node server.js` and pressing Enter. You'll see something like this:
   ```
   Big screen (host):  http://localhost:3000/host   (PIN: trivia)
   Phones on the same Wi-Fi open:  http://192.168.1.23:3000
   ```
5. On the laptop, open **http://localhost:3000/host** in Chrome, enter the PIN `trivia` and click **Full screen**. Connect the laptop to the TV if you like.
6. Players scan the QR code or type the address shown on screen into their phone's browser.

To stop the game, press **Ctrl+C** in the terminal.

**If phones can't connect:**
- Make sure the phones are on the same Wi-Fi as the laptop, not on mobile data.
- Windows may ask whether to allow Node.js through the firewall. Click **Allow** and tick **Private networks**.
- Some guest or hotel Wi-Fi networks block devices from reaching each other. Use a home network, or use Option B.

---

## Option B: put it online (free, works from anywhere, about 20 minutes)

This gives you a permanent link like `https://my-trivia.onrender.com`. Players can join from any network, including mobile data.

1. **Create a free GitHub account** at https://github.com.
2. **Create a new repository:** click **+** at the top right, choose **New repository**, name it `trivia-night` and click **Create repository**.
3. **Upload the files.** Click **uploading an existing file**, then drag in *everything inside* the `trivia-night` folder (`server.js`, `package.json`, `questions.json` and the `public` folder). Click **Commit changes**.
4. **Create a free Render account** at https://render.com and sign in with GitHub.
5. **Create the service.** Click **New +**, then **Web Service**, and pick your `trivia-night` repository. Use these settings:
   - **Build command:** leave it blank, or use `npm install`
   - **Start command:** `node server.js`
   - **Instance type:** Free
   - Under **Environment Variables**, add `HOST_PIN` with a secret PIN of your own. This stops guests from controlling the game.
6. Click **Create Web Service** and wait a few minutes. Render then gives you your link.
7. **Big screen:** open `https://your-link.onrender.com/host`. **Phones:** open `https://your-link.onrender.com`. The QR code on the host screen points to the right place.

**Good to know:**
- On Render's free tier the server goes to sleep after about 15 minutes with no visitors, and the first visit takes up to a minute to wake it. **Open the host screen a few minutes before the party starts.**
- Scores live in memory. If the server restarts or goes to sleep, the game starts over.
- To change the questions later, edit `questions.json` on GitHub (click the file, then the pencil icon). Render redeploys automatically.

---

## Changing the questions

Everything is in **`questions.json`**. Each question looks like this:

```json
{
  "question": "Which country flies this flag?",
  "options": ["Ireland", "Nigeria", "Italy", "Mexico"],
  "correct": "Nigeria",
  "seconds": 20,
  "image": "flag.svg"
}
```

| Field | Required? | What it does |
|---|---|---|
| `question` | yes | The question text |
| `options` | yes | 2 to 4 answers |
| `correct` | yes, for quiz questions | The right answer, typed exactly as it appears in `options` |
| `type` | no | Use `"poll"` for a question with no right answer, and leave out `correct` |
| `seconds` | no | Time to answer (default 20) |
| `image` | no | A picture file in `public/media/` (jpg, png, gif, webp or svg), shown on the big screen |
| `audio` | no | A sound file in `public/media/` (mp3, wav, m4a or ogg), played on the big screen |

- **Pictures and sound clips:** put the files in `public/media/` and type the exact file name in the question.
- **Commas:** separate questions with commas, but don't put a comma after the last one.
- **Checking:** when the server starts, it tells you if a question has a mistake and skips that question.
- **Reloading:** after you edit the questions, restart the server or click **New game** on the final screen.

## Host controls
- **Space** or the yellow button moves the game to the next step.
- The game reveals the answer automatically when time runs out or when everyone has answered.
- In the lobby, click **✕** on a name to remove a player.
- **Play again** keeps the same players and resets the scores. **New game** clears everyone.
- A player who loses their connection or reloads the page rejoins automatically with their score.
