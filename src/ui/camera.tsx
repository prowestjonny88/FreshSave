import {tr} from "../locale.ts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { scanBarcodes } from "../services/vision.ts";
import { Button } from "./primitives.tsx";

type CameraProps = {
  onRead: (value: string) => void;
  close: () => void;
};

export function Camera(props: CameraProps) {
  const { close } = props;
  const video = useRef<HTMLVideoElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const onReadRef = useRef(props);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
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
    scanBarcodes(element, (code) => {
      if (!active || read) return;
      read = true;
      onReadRef.current.onRead(code);
    })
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
            ? tr("Camera access blocked")
            : name === "NotFoundError" || name === "DevicesNotFoundError"
              ? tr("No camera found")
              : tr("Camera unavailable"),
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
  }, []);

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
      <div className="camera-preview" hidden={!!error}>
        <video ref={video} muted playsInline aria-label={tr("Barcode preview")} />
        {ready && <span className="camera-guide barcode-guide" aria-hidden="true" />}
        {!ready && !error && <p role="status">{tr("Opening camera…")}</p>}
      </div>
      {error ? (
        <div className="scan-message scan-message-warn" role="alert">
          <strong>{error}</strong>
          <span>
            {error === "Camera access blocked" &&
              "Allow camera access in your browser’s site settings to use it. "}{tr("Enter the barcode number below.")}</span>
        </div>
      ) : ready ? (
        <p className="camera-hint">{tr("Fit the barcode inside the guide.")}</p>
      ) : null}
      <div className="row-acts">
        <Button className="btn sec" onClick={close}>{tr("Close camera")}</Button>
      </div>
    </div>
  );
}
