// Narration for the scroll story's narrated tour ("One rule, forever").
// Single source of truth: the Gemini generator reads it in Node
// (audio/<id>.mp3) and the page reads it in the browser (story.js paces
// each chapter by its length until the audio is recorded).
(function () {
  var N = [
    { id: 'story-01', text: "Take a number. Square it, and add a constant, c. Then do it again, and again, forever. That is the whole rule. It fits on a napkin, yet it hides one of the most intricate shapes in mathematics. To find it, we only need to ask one question of each starting value: does the number stay close, or does it run away?" },
    { id: 'story-02', text: "Start at zero and follow two values of c. The first hops around the plane and settles into a loop of three points that it will circle forever. The second takes a few hesitant steps, then crosses the circle of radius two. Past that line there is no way back. It is certain to escape to infinity." },
    { id: 'story-03', text: "Now ask that question of every point at once. After one pass of the rule, the points that might stay fill a simple disc. After two, an oval. Each pass trims the outline a little tighter, and slowly a shape appears: a heart with a circle beside it, wrapped in endlessly branching filaments. That shape is the Mandelbrot set." },
    { id: 'story-04', text: "Every part of the set has a rhythm. Points in the big heart, the main cardioid, settle on a single value. The circle to its left holds points that alternate between two. The bulb on top cycles through three. Each bulb has its own period, arranged in a precise order, like notes on a scale. Between them run valleys named for what they look like: seahorses, and elephants." },
    { id: 'story-05', text: "Zoom into the valley between the heart and the circle. The boundary unfolds into spirals of seahorse tails, and each tail is made of smaller spirals. However far you go, the detail never runs out, because the boundary is infinitely intricate. Somewhere down here, a tiny copy of the whole set is waiting, complete with its own valleys." },
    { id: 'story-06', text: "Every point of the map has a twin. Fix c, and instead ask which starting values of z stay bounded. The answer is a Julia set. When c sits inside the Mandelbrot set, its Julia set is one connected piece. Step outside, and it shatters into dust. The Mandelbrot set is a catalogue of all of them: a map of which Julia sets hold together." },
    { id: 'story-07', text: "Finally, look along the spine, the real line through the middle. For each value of c, plot where the orbit settles. One value splits into two, then four, then eight, faster and faster, until the pattern dissolves into chaos. The ratio between those splits approaches four point six six nine, Feigenbaum's constant. The same number turns up in dripping taps, heart rhythms and animal populations. One rule, repeated forever." }
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = N;
  else window.FRACTAL_NARRATION = N;
})();
