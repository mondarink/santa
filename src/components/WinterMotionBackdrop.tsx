import { motion, useReducedMotion } from 'motion/react';

interface SnowMote {
  id: number;
  left: string;
  size: number;
  duration: number;
  delay: number;
  driftX: number;
  opacity: number;
}

const SNOW_MOTES: SnowMote[] = [
  { id: 1, left: '6%', size: 5, duration: 15, delay: 0, driftX: 18, opacity: 0.38 },
  { id: 2, left: '14%', size: 7, duration: 19, delay: 2.5, driftX: -22, opacity: 0.26 },
  { id: 3, left: '23%', size: 4, duration: 13, delay: 5, driftX: 14, opacity: 0.42 },
  { id: 4, left: '34%', size: 6, duration: 18, delay: 1.2, driftX: -16, opacity: 0.3 },
  { id: 5, left: '46%', size: 5, duration: 16, delay: 3.8, driftX: 20, opacity: 0.32 },
  { id: 6, left: '58%', size: 8, duration: 22, delay: 0.8, driftX: -24, opacity: 0.22 },
  { id: 7, left: '67%', size: 4, duration: 14, delay: 4.5, driftX: 15, opacity: 0.4 },
  { id: 8, left: '76%', size: 6, duration: 17, delay: 2.0, driftX: -18, opacity: 0.3 },
  { id: 9, left: '85%', size: 5, duration: 15, delay: 6.1, driftX: 16, opacity: 0.36 },
  { id: 10, left: '93%', size: 7, duration: 20, delay: 1.5, driftX: -20, opacity: 0.25 },
];

export function WinterMotionBackdrop() {
  const prefersReduced = useReducedMotion();

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden z-0"
    >
      {/* Subtle ambient winter warmth & frost gradients (pure GPU opacity/transform) */}
      <div className="absolute inset-0 bg-winter-dots opacity-55" />
      <div
        className="absolute -top-36 right-[-8%] w-[520px] h-[520px] rounded-full opacity-35 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(214,51,72,0.14) 0%, rgba(248,246,241,0) 72%)',
        }}
      />
      <div
        className="absolute top-[38%] -left-40 w-[460px] h-[460px] rounded-full opacity-30 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(22,101,68,0.11) 0%, rgba(248,246,241,0) 72%)',
        }}
      />

      {!prefersReduced &&
        SNOW_MOTES.map((mote) => (
          <motion.span
            key={mote.id}
            initial={{ y: '-8vh', x: 0, opacity: 0 }}
            animate={{
              y: ['-8vh', '108vh'],
              x: [0, mote.driftX, -mote.driftX * 0.6, 0],
              opacity: [0, mote.opacity, mote.opacity, 0],
            }}
            transition={{
              duration: mote.duration,
              delay: mote.delay,
              repeat: Infinity,
              ease: 'linear',
            }}
            style={{
              left: mote.left,
              width: mote.size,
              height: mote.size,
            }}
            className="absolute top-0 rounded-full bg-[#D63348]/20 shadow-[0_0_8px_rgba(255,255,255,0.9)]"
          />
        ))}
    </div>
  );
}
