import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { capturePack, openCamera, scanBarcodes, type PackCapture } from "../services/vision.ts";
import { Button } from "./primitives.tsx";

type CameraProps = (
  | { kind: "photo"; onRead: (value: PackCapture) => void }
  | { kind: "barcode"; onRead: (value: string) => void }
) & {
  close: () => void;
};

export function Camera(props: CameraProps) {
  const { kind, close } = props;
  const video = useRef<HTMLVideoElement>(null);
  const guide = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const onReadRef = useRef(props);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [captureError, setCaptureError] = useState(false);
  useLayoutEffect(() => {
    panel.current?.querySelector("button")?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    onReadRef.current = props;
  }, [props]);
  useEffect(() => {
    const element = video.current!;
    let active = true;
    let read = false;
    let stop: (() => void) | undefined;
    const opening =
      kind === "photo"
        ? openCamera(element, { width: { ideal: 1920 }, height: { ideal: 1080 } })
        : scanBarcodes(element, (code) => {
            if (!active || read) return;
            read = true;
            const current = onReadRef.current;
            if (current.kind === "barcode") current.onRead(code);
          });
    opening
      .then((cleanup) => {
        if (active) {
          stop = cleanup;
          setReady(true);
        } else cleanup();
      })
      .catch((cause: unknown) => {
        if (!active) return;
        const name = cause instanceof Error ? cause.name : "";
        setError(
          name === "NotAllowedError" || name === "SecurityError"
            ? "Camera access blocked"
            : name === "NotFoundError" || name === "DevicesNotFoundError"
              ? "No camera found"
              : "Camera unavailable",
        );
      });
    return () => {
      active = false;
      stop?.();
      if (element.srcObject instanceof MediaStream) {
        element.srcObject.getTracks().forEach((track) => track.stop());
        element.srcObject = null;
      }
    };
  }, [kind]);

  return (
    <div
      className="scan-camera"
      ref={panel}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          close();
        }
      }}
    >
      <div className={`camera-preview${kind === "photo" ? " pack-preview" : ""}`} hidden={!!error}>
        <video
          ref={video}
          muted
          playsInline
          aria-label={kind === "photo" ? "Pack photo preview" : "Barcode preview"}
        />
        {ready && (
          <span
            ref={guide}
            className={"camera-guide " + (kind === "barcode" ? "barcode-guide" : "")}
            aria-hidden="true"
          />
        )}
        {!ready && !error && <p role="status">Opening camera…</p>}
      </div>
      {error ? (
        <div className="scan-message scan-message-warn" role="alert">
          <strong>{error}</strong>
          <span>
            {error === "Camera access blocked" &&
              "Allow camera access in your browser’s site settings to use it. "}
            {kind === "photo"
              ? "Upload a label photo or enter the date by hand."
              : "Enter the barcode number below."}
          </span>
        </div>
      ) : ready ? (
        <p className="camera-hint">
          {kind === "photo"
            ? "Fit the printed date and its wording inside the guide. A nearby barcode is optional."
            : "Fit the barcode inside the guide. It scans automatically."}
        </p>
      ) : null}
      {captureError && <p className="formerr" role="alert">Couldn’t capture the label. Hold the pack steady and try again.</p>}
      <div className="row-acts">
        <Button className="btn sec" onClick={close}>
          Close camera
        </Button>
        {props.kind === "photo" && !error && (
          <Button
            disabled={!ready}
            onClick={() => {
              const photo = video.current && guide.current && capturePack(video.current, guide.current);
              if (photo) props.onRead(photo);
              else setCaptureError(true);
            }}
          >
            Read pack photo
          </Button>
        )}
      </div>
    </div>
  );
}
