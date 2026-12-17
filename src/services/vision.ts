/**
 * Browser vision helpers: OCR (tesseract.js, pre-trained, on-device) and barcode scanning
 * (native BarcodeDetector, falling back to ZXing). Web equivalent of Google ML Kit
 * Text Recognition + Barcode Scanning. Libraries are loaded lazily.
 */
import { parseOcrDate, type OcrDate } from "../domain/ocr-date.ts";
import { gtinOk } from "../domain/barcode.ts";

export async function readExpiry(
  image: string,
  { guided = false, onProgress }: { guided?: boolean; onProgress?: (pct: number) => void } = {},
): Promise<OcrDate> {
  const { createWorker, PSM } = await import("tesseract.js");
  const [{ default: workerPath }, { default: corePath }, { default: weightsPath }] =
    await Promise.all([
      import("tesseract.js/dist/worker.min.js?url"),
      import("tesseract.js-core/tesseract-core-lstm.wasm.js?url"),
      import("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url"),
    ]);
  let reportInitializationError: (reason: unknown) => void = () => {};
  const initializationError = new Promise<never>((_, reject) => {
    reportInitializationError = reject;
  });
  // The worker reports model initialization failures through errorHandler.
  const opening = createWorker("eng", 1, {
    workerPath: new URL(workerPath, document.baseURI).href,
    corePath: new URL(corePath, document.baseURI).href,
    langPath: new URL(".", new URL(weightsPath, document.baseURI)).href,
    workerBlobURL: false,
    errorHandler: reportInitializationError,
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text") onProgress?.(Math.round(m.progress * 100));
    },
  });
  const worker = await Promise.race([opening, initializationError]);
  try {
    const read = async (source: string | HTMLCanvasElement) => {
      const { data } = await worker.recognize(source);
      return parseOcrDate(data.text || "");
    };
    const first = await read(image);
    if (first.detection !== "failed") return first;

    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const sparse = await read(image);
    if (sparse.detection !== "failed") return sparse;

    // Uploads can include a small label in a wide photo. A camera capture is already cropped to the guide.
    const picture = new Image();
    picture.src = image;
    await picture.decode();
    const crop = guided ? 0.8 : 0.5;
    const width = picture.naturalWidth * crop;
    const height = picture.naturalHeight * crop;
    const scale = Math.min(2, 1600 / Math.max(width, height));
    const inset = document.createElement("canvas");
    inset.width = Math.max(1, Math.round(width * scale));
    inset.height = Math.max(1, Math.round(height * scale));
    inset.getContext("2d")!.drawImage(
      picture, (picture.naturalWidth - width) / 2, (picture.naturalHeight - height) / 2,
      width, height, 0, 0, inset.width, inset.height,
    );
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    return await read(inset);
  } finally {
    await worker.terminate();
  }
}

export const cameraAvailable = () =>
  typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

export async function openCamera(video: HTMLVideoElement, constraints: MediaTrackConstraints = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, ...constraints },
    audio: false,
  });
  const stop = () => {
    stream.getTracks().forEach((track) => track.stop());
    if (video.srcObject === stream) video.srcObject = null;
  };
  try {
    if (!video.isConnected) throw new Error("Camera view closed.");
    video.srcObject = stream;
    video.setAttribute("playsinline", "true");
    await video.play();
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}

export interface PackCapture {
  photo: string;
  dateImage: string;
}

function captureFrame(
  video: HTMLVideoElement,
  x: number,
  y: number,
  width: number,
  height: number,
  maxSize: number,
) {
  const scale = Math.min(1, maxSize / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")!.drawImage(video, x, y, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function capturePack(video: HTMLVideoElement, guide: HTMLElement): PackCapture | undefined {
  if (!video.videoWidth || !video.videoHeight || video.readyState < video.HAVE_CURRENT_DATA)
    return;
  const preview = video.getBoundingClientRect();
  const frame = guide.getBoundingClientRect();
  // The preview is centered with object-fit: cover. Undo its scaling and clipping.
  const scale = Math.max(preview.width / video.videoWidth, preview.height / video.videoHeight);
  if (scale <= 0) return;
  const left = preview.left + (preview.width - video.videoWidth * scale) / 2;
  const top = preview.top + (preview.height - video.videoHeight * scale) / 2;
  const x = Math.max(0, Math.floor((frame.left - left) / scale));
  const y = Math.max(0, Math.floor((frame.top - top) / scale));
  const right = Math.min(video.videoWidth, Math.ceil((frame.right - left) / scale));
  const bottom = Math.min(video.videoHeight, Math.ceil((frame.bottom - top) / scale));
  if (right <= x || bottom <= y) return;

  return {
    photo: captureFrame(video, 0, 0, video.videoWidth, video.videoHeight, 1280).toDataURL("image/jpeg", 0.85),
    dateImage: captureFrame(video, x, y, right - x, bottom - y, 1600).toDataURL("image/png"),
  };
}

type Detector = { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> };

export async function readPhotoBarcode(source: string): Promise<string | undefined> {
  const image = new Image();
  image.src = source;
  await image.decode();
  const { BrowserMultiFormatReader } = await import("@zxing/browser");
  const { BarcodeFormat, DecodeHintType, NotFoundException } = await import("@zxing/library");
  const hints = new Map([
    [
      DecodeHintType.POSSIBLE_FORMATS,
      [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.ITF],
    ],
  ]);
  try {
    const result = await new BrowserMultiFormatReader(hints).decodeFromImageElement(image);
    const code = result.getText();
    return gtinOk(code) ? code : undefined;
  } catch (error) {
    if (!(error instanceof NotFoundException)) throw error;
  }
}

/** Start scanning barcodes from the camera. Returns a stop function. */
export async function scanBarcodes(
  video: HTMLVideoElement,
  onCode: (code: string) => void,
): Promise<() => void> {
  const Native = (globalThis as unknown as { BarcodeDetector?: new (o: object) => Detector })
    .BarcodeDetector;
  if (Native) {
    let detector: Detector | undefined;
    try {
      detector = new Native({ formats: ["ean_13", "ean_8", "upc_a", "itf"] });
    } catch {
      /* use the library if native detection is unavailable */
    }
    if (detector) return startNativeBarcodeScan(video, detector, onCode);
  }
  const { BrowserMultiFormatReader } = await import("@zxing/browser");
  const reader = new BrowserMultiFormatReader();
  const stopCamera = await openCamera(video);
  try {
    const stream = video.srcObject as MediaStream;
    const controls = await reader.decodeFromStream(stream, video, (result) => {
      if (result) onCode(result.getText());
    });
    return () => {
      controls.stop();
      stopCamera();
    };
  } catch (error) {
    stopCamera();
    throw error;
  }
}

async function startNativeBarcodeScan(
  video: HTMLVideoElement,
  detector: Detector,
  onCode: (code: string) => void,
) {
  const stopCamera = await openCamera(video);
  let live = true;
  const tick = async () => {
    if (!live) return;
    try {
      const found = await detector.detect(video);
      if (live && found[0]?.rawValue) onCode(found[0].rawValue);
    } catch {
      /* frame not ready */
    }
    if (live) setTimeout(tick, 250);
  };
  void tick();
  return () => {
    live = false;
    stopCamera();
  };
}
