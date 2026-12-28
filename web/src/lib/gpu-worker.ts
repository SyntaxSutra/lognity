// Waking the graphics card takes half a second or more, and whoever asks first has to wait.
// This asks from the side, so the page does not.
new OffscreenCanvas(1, 1).getContext("webgl2");
postMessage("awake");
