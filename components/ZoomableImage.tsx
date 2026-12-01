"use client";

import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useBackdropDismiss } from "@/hooks/useBackdropDismiss";
import "./image-preview.css";

export function ZoomableImage({ alt, ...props }: ComponentProps<"img">) {
  const { t } = useI18n();
  const [source, setSource] = useState("");
  const open = (img: HTMLImageElement) => setSource(img.currentSrc || img.src);
  return <>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img {...props} alt={alt} role="button" tabIndex={0} aria-haspopup="dialog" aria-label={alt || props.title || t("general.imagePreview")}
      style={{ ...props.style, cursor: "zoom-in" }}
      onClick={e => { e.preventDefault(); e.stopPropagation(); open(e.currentTarget); }}
      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); open(e.currentTarget); } }} />
    {source && createPortal(<ImagePreview src={source} alt={alt || props.title || ""} close={() => setSource("")} />, document.body)}
  </>;
}

function ImagePreview({ src, alt, close }: { src: string; alt: string; close: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const photo = useRef<HTMLImageElement>(null);
  const [zoomPercent, setZoomPercent] = useState(100);
  const backdrop = useBackdropDismiss(close);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    const img = photo.current!;
    let scale = 1, x = 0, y = 0;
    const move = (factor: number, px: number, py: number, dx = 0, dy = 0) => {
      const next = Math.min(12, Math.max(0.25, scale * factor));
      const ratio = next / scale;
      const bound = (value: number, size: number, viewport: number) => {
        const limit = Math.max(0, (size * next - viewport) / 2);
        return Math.max(-limit, Math.min(limit, value));
      };
      x = bound(x * ratio + (px - modal.clientWidth / 2) * (1 - ratio) + dx, img.offsetWidth, modal.clientWidth);
      y = bound(y * ratio + (py - modal.clientHeight / 2) * (1 - ratio) + dy, img.offsetHeight, modal.clientHeight);
      if (next !== scale) setZoomPercent(Math.round(next * 100));
      scale = next;
      img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? modal.clientHeight : 1;
      move(Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.002)), e.clientX, e.clientY);
    };
    const points = new Map<number, { x: number; y: number }>();
    const measure = () => {
      const [a, b = a] = points.values();
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.target instanceof Element && e.target.closest('button')) return;
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (e.target instanceof Element) e.target.setPointerCapture(e.pointerId);
    };
    const drag = (e: PointerEvent) => {
      if (!points.has(e.pointerId)) return;
      const before = measure();
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = measure();
      move(before.span && after.span ? after.span / before.span : 1, before.x, before.y, after.x - before.x, after.y - before.y);
    };
    const end = (e: PointerEvent) => { points.delete(e.pointerId); };
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    modal.addEventListener('wheel', wheel, { ...options, passive: false });
    modal.addEventListener('pointerdown', down, options);
    modal.addEventListener('pointermove', drag, options);
    modal.addEventListener('lostpointercapture', end, options);
    return () => { listeners.abort(); modal.close(); }; 
  }, []);
  return <dialog ref={dialog} className="image-preview" aria-label={t("general.imagePreview")}
    onCancel={e => { e.preventDefault(); close(); }} onKeyDown={e => e.stopPropagation()}
    onClick={e => { e.preventDefault(); e.stopPropagation(); }}>
    <div className="image-preview-stage" {...backdrop}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={photo} src={src} alt={alt} draggable={false} referrerPolicy="no-referrer" />
      <div className="image-preview-controls">
        <span className="image-preview-scale">{zoomPercent}%</span>
        <button type="button" className="image-preview-close" onClick={close} aria-label={t("general.close")}><X size={22} /></button>
      </div>
    </div>
  </dialog>;
}
