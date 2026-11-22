
// Runs the Detectra model. Preprocessing follows the model card:
// shortest edge -> 440, center crop 384, scale to [0,1], ImageNet normalize.

const MODEL_URL = chrome.runtime.getURL("models/model.onnx");
const SIZE = 384;
const RESIZE_TO = 440;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

ort.env.wasm.wasmPaths = chrome.runtime.getURL("vendor/");
ort.env.wasm.numThreads = 1; // multi-threading needs cross-origin isolation, which extension pages lack

let sessionPromise;
let provider;

function getSession() {
  sessionPromise ??= (async () => {
    for (const ep of ["webgpu", "wasm"]) { // fastest first, with a fallback
      try {
        const session = await ort.InferenceSession.create(MODEL_URL, { executionProviders: [ep] });
        provider = ep;
        return session;
      } catch (err) {
        console.warn("[detector] backend failed:", ep, err);
      }
    }
    throw new Error("no ONNX backend could load the model");
  })();
  sessionPromise.catch(() => { sessionPromise = undefined; }); // allow a retry after a failure
  return sessionPromise;
}

async function imageToTensor(url) {
  const blob = await (await fetch(url)).blob();
  const bitmap = await createImageBitmap(blob);

  // "resize shortest edge to 440, then center-crop 384" is the same as cropping
  // a centered square of (min side * 384/440) from the original and scaling it to 384.
  const side = Math.min(bitmap.width, bitmap.height) * SIZE / RESIZE_TO;
  const sx = (bitmap.width - side) / 2;
  const sy = (bitmap.height - side) / 2;

  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // transparent PNGs land on white
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, SIZE, SIZE);
  bitmap.close();

  const rgba = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const plane = SIZE * SIZE;
  const chw = new Float32Array(3 * plane); // channel-first layout
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) {
      chw[c * plane + i] = (rgba[i * 4 + c] / 255 - MEAN[c]) / STD[c];
    }
  }
  return new ort.Tensor("float32", chw, [1, 3, SIZE, SIZE]);
}

async function classifyNow(url) {
  const session = await getSession();
  const start = performance.now();
  const input = await imageToTensor(url);
  const outputs = await session.run({ [session.inputNames[0]]: input });
  const out = outputs[session.outputNames[0]];
  const logit = Number(out.data[0]);
  return {
    prob: 1 / (1 + Math.exp(-logit)), // probability the image is AI-generated
    logit,
    provider,
    outputType: out.type,
    ms: Math.round(performance.now() - start)
  };
}

// Only one inference may run at a time: an ONNX session can't handle overlapping runs.
let queueTail = Promise.resolve();

function classify(url) {
  const result = queueTail.then(() => classifyNow(url));
  queueTail = result.catch(() => {}); // a failed image must not block the ones behind it
  return result;
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.target !== "offscreen" || msg.type !== "classify") return;
  classify(msg.url).then(reply, err => reply({ error: String(err) }));
  return true;
});