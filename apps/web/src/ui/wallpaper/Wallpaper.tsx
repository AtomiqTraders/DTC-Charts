import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { getBlob } from "../../lib/blobStore";
import { useStore } from "../../state/store";
import { themeByName } from "../../state/themes";
import { ShaderCanvas } from "./ShaderCanvas";

/** Full-screen layer behind the app: shader, image, or video, plus dim and parallax. */
export function Wallpaper() {
  const wp = useStore((s) => s.wallpaper);
  const perf = useStore((s) => s.performanceMode);
  const theme = useStore((s) => themeByName(s.theme));
  const [url, setUrl] = useState<string | null>(null);
  const layer = useRef<HTMLDivElement>(null);

  // Uploaded media lives in IndexedDB; turn it into an object URL.
  useEffect(() => {
    if ((wp.kind !== "image" && wp.kind !== "video") || !wp.blobId) return setUrl(null);
    let u: string | null = null;
    let cancelled = false;
    getBlob(wp.blobId).then((b) => {
      if (cancelled || !b) return;
      u = URL.createObjectURL(b);
      setUrl(u);
    });
    return () => {
      cancelled = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [wp.kind, wp.blobId]);

  // Parallax: the layer drifts slightly opposite to the pointer.
  useEffect(() => {
    const el = layer.current;
    if (!el || !wp.parallax || perf) {
      if (el) el.style.transform = "";
      return;
    }
    let raf = 0;
    let x = 0, y = 0, tx = 0, ty = 0;
    const onMove = (e: PointerEvent) => {
      tx = (e.clientX / innerWidth - 0.5) * -18;
      ty = (e.clientY / innerHeight - 0.5) * -12;
    };
    const tick = () => {
      x += (tx - x) * 0.06;
      y += (ty - y) * 0.06;
      el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.05)`;
      raf = requestAnimationFrame(tick);
    };
    window.addEventListener("pointermove", onMove);
    tick();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
    };
  }, [wp.parallax, perf]);

  const key = `${wp.kind}:${wp.blobId ?? ""}`;
  let media: React.ReactNode = null;
  if (wp.kind === "aurora" || wp.kind === "particles" || wp.kind === "waves")
    media = <ShaderCanvas shader={wp.kind} accent={theme.accent} accent2={theme.accent2} still={perf} />;
  else if (wp.kind === "image" && url) media = <img className="wallpaper__media" src={url} alt="" />;
  else if (wp.kind === "video" && url)
    media = perf ? (
      <video className="wallpaper__media" src={url} muted playsInline preload="metadata" />
    ) : (
      <video className="wallpaper__media" src={url} autoPlay loop muted playsInline />
    );

  return (
    <div className="wallpaper" aria-hidden>
      <div ref={layer} className="wallpaper__layer" style={{ filter: wp.blur ? `blur(${wp.blur}px)` : undefined }}>
        <AnimatePresence mode="sync">
          {media && (
            <motion.div key={key} className="wallpaper__fade" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.9 }}>
              {media}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="wallpaper__dim" style={{ opacity: wp.dim }} />
      <div className="wallpaper__grain" />
    </div>
  );
}
