# Wordle

A Wordle game and solver with customizable themes, a preferred starting word, and suggestions for your next guess.

**Play here:**  
[Wordle](https://tooreal.netlify.app/wordle) - Netlify App for Wordle

## Features

- **Play mode:** Guess a randomly selected five-letter word in six attempts.
- **Solve mode:** Enter guesses and adjust tile colors to match another Wordle game.
- **Solver suggestions:** View remaining possible words and recommended guesses.
- **Starting word:** Choose a preferred first guess and enable or disable automatic filling.
- **Appearance:** Choose a light theme, dark theme, or follow your device settings.
- **Responsive layout:** Play on desktop and mobile.
- **Win celebration:** Celebrate a correct answer with bouncing tiles and confetti.
- **Local settings:** Your preferences and starting word are saved in your browser.

## How to play

1. Select **Play**.
2. Enter a five-letter word using your keyboard or the mobile input.
3. Press **Enter** to submit your guess.
4. Use the tile colors to find the answer:
   - **Jade:** The letter is in the correct position.
   - **Iris:** The letter is in the word but in a different position.
   - **Neutral:** The letter is absent from the word.
5. Find the word within six guesses.

## How to use the solver

1. Select **Solve**.
2. Enter a five-letter guess and press **Enter**.
3. Click or tap the tiles to cycle their colors until they match your Wordle results.
4. Review the **Possible Words** and **Best Guesses** panels.
5. Select a suggested guess to enter and submit it.

Use the arrows in **Best Guesses** to browse the available suggestions.

## Settings

Open the gear button to configure:

- **Theme:** System, Light, or Dark.
- **First Guess:** Enable or disable automatic filling of your preferred starting word.
- **Starting word:** Edit your word or reset it to SLATE.

Settings are stored locally in the browser.

## Built with

- HTML
- CSS
- JavaScript
- Outfit
- Lucide Icons

## Word list

The app expects a text file to contain one five-letter word per line. Words are loaded when the page starts.

## Third-party resources

- [Outfit](https://github.com/Outfitio/Outfit-Fonts) - SIL Open Font License 1.1
- [Lucide Icons](https://github.com/lucide-icons/lucide) - ISC License

No open-source license has been specified for the app's own source code.