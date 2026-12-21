/** A ribbon of Bézier curves that narrows as it approaches the headline. */
export function SignalWaves() {
  return (
    <div className="signal-waves pointer-events-none absolute inset-x-0" aria-hidden="true">
      {["left", "right"].map((side) => (
        <svg key={side} viewBox="0 0 500 400" preserveAspectRatio="none"
          className={`absolute h-full ${side === "left" ? "left-0" : "right-0 -scale-x-100 -scale-y-100"}`}>
          <defs>
            <linearGradient id={`wave-${side}`}>
              <stop stopColor="#3474ff" stopOpacity=".42" />
              <stop offset=".5" stopColor="#2865ff" stopOpacity=".77" />
              <stop offset=".96" stopColor="#80afff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <g stroke={`url(#wave-${side})`} fill="none" strokeWidth="1.2">
            {Array.from({ length: 36 }, (_, i) => (
              <path key={i} d={`M-10 ${80 + i * 6}
                C${130 - i} ${-40 + i * 10} ${155 + i * 2} ${374 - i * 9} ${295 + i * 2} ${285 - i * 2}
                C${355 + i * 2} ${247 + i} 430 200 510 220`} />
            ))}
          </g>
        </svg>
      ))}
    </div>
  );
}
