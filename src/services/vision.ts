// Barcode scanner with native detection and a ZXing fallback.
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

type Detector = { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> };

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
