export function WinterMotionBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden z-0"
    >
      <div
        className="absolute top-[42%] -left-44 w-[440px] h-[440px] rounded-full opacity-25 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(217,38,56,0.08) 0%, rgba(247,246,242,0) 72%)',
        }}
      />
      <div
        className="absolute bottom-[-8%] right-[-8%] w-[480px] h-[480px] rounded-full opacity-25 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(22,66,52,0.09) 0%, rgba(247,246,242,0) 72%)',
        }}
      />
    </div>
  );
}
