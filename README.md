# Connect 4

Play Connect 4 in the browser against one of three bots: https://duct-tape-magic.github.io/connect-4/

| Bot | How it plays |
| --- | --- |
| Easy | Takes a win when it sees one, blocks you about half the time, otherwise plays loosely |
| Medium | Looks four moves ahead |
| Hard | Searches as deep as it can in 1.5 seconds (alpha-beta with a transposition table) |

Keys: `1`–`7` drop a disc, `u` undo, `n` new game.

It is plain HTML, CSS and JavaScript with no build step. `engine.js` holds the rules and bots, `game.js` the page.
Run the tests with `node test/engine.test.js`.
