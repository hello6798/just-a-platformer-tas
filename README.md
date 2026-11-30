# TAS (not ported over yet)

## Keybinds
f: step frame

v: step frame count (warns at 100000 and above for hopefully obvious reasons)

q: set fps (doesn't work while unpaused for safety)

i: save state

o: load state

p: pause/unpause

t: time speed (will autopause if more than a hundred "frames" have been simulated in a single frame to prevent high fps crashes)

e: exports

g: sets ghost iteration count

y: calculates the fps needed to get to a certain y value in a certain amount of steps

x: calculates the fps needed to get to a certain x value in a single subframe assuming |dx|<1 (I actually had to calculate this myself this time)

0-9: sets save state

## AI Disclosure
AI **WAS** used in the making of some features. Primarily video exporting, representing the calculation for the y value, and the minified stringifier. AI was used in no other feature additions.

# just a platformer (original readme)

An attempt from me to create a platformer.

## Play It

- [Main Game](https://thetastypi.github.io/just-a-platformer/index.html)
- [On CoolMathGames](https://www.coolmathgames.com/0-just-a-platformer)
- [Level Editor](https://thetastypi.github.io/just-a-platformer/levelEditor/index.html)

## Credits

### Code Contributors

- [TheTastyPi](https://thetastypi.github.io/)
- [aShorterName](https://github.com/aShorterName)
- [Yhvr](https://yhvr.me/)

### Libraries

- The options menu uses [Vue.JS](https://vuejs.org/).
- The level editor uses [flua](https://github.com/fiatjaf/flua) for advanced scripting, which uses [Fengari](https://fengari.io/).
- The level editor also uses [Monaco](https://github.com/Microsoft/monaco-editor) for the code editor and [lz-string](https://github.com/pieroxy/lz-string/) to compress code in saves.
