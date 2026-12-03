import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import MotionControl from "../design/MotionControl";

export default function About({ open, onClose }: { open: boolean; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    ref.current?.focus();
    const f = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="modal-back" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="about-title"
            tabIndex={-1}
            ref={ref}
            initial={{ y: 16, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 16, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="about-title" className="t-title">About &amp; credits</h2>
            <p>
              CampusPath is built on the dataset of the original <strong>IIT Kanpur 3D Map</strong> project by{" "}
              <strong>Nisarg Parashar</strong>, used with the creator's permission for educational, non-commercial use:{" "}
              <a href="https://nisarg3176.github.io/iitk-3d-map/" target="_blank" rel="noreferrer noopener">nisarg3176.github.io/iitk-3d-map</a>.
            </p>
            <p>
              Parts of the data probably derive from OpenStreetMap (OSM identifiers are present in the dataset):
              © OpenStreetMap contributors. This attribution is to be confirmed with the dataset creator.
            </p>
            <p>
              Routing, search and the algorithm traces come from our own independent C++ engine. The reference JavaScript
              router of the original project is used only as a test oracle.
            </p>
            <ul>
              <li>Walking times are estimates from reference walking speeds, not measurements.</li>
              <li>Closed roads come from the original project's author and are not independently verified.</li>
              <li>Routes start and end at the nearest walkable path; this is not a verified entrance.</li>
              <li>This is not accessibility information (steps are a road type only).</li>
              <li>The landing's opening animation is a geometric reveal, not an algorithm run.</li>
              <li>Heights shown only where the dataset records floors; other buildings are neutral blocks; vertical scale is stylised.</li>
            </ul>
            <p><strong>A student project, not an official IIT Kanpur website.</strong></p>
            <MotionControl className="mc-about" />
            <button className="ws-btn ws-btn-dark" onClick={onClose}>Close</button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
