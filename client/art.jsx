import React from "react";
export function Buddy({ mode = "book" }) {
  const book = mode === "book",
    basket = mode === "basket";
  return (
    <g
      stroke="#382d42"
      strokeWidth="3"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d="M82 53Q79 23 98 13" fill="none" />
      <path d="M84 34Q77 8 52 12Q53 35 84 34" fill="#83c69b" />
      <path d="M84 30Q87 2 117 6Q116 28 84 30" fill="#aece75" />
      <path
        d="M12 113C11 85 24 40 68 36C119 29 143 65 147 103Q160 130 139 136C131 149 33 151 19 136Q2 134 12 113Z"
        fill="#fffaf1"
      />
      <path
        d="M13 116Q15 145 75 138Q140 143 147 108Q157 132 137 134Q118 148 28 138Q6 135 13 116"
        fill="#f5dfcd"
        stroke="none"
      />
      <ellipse cx="39" cy="92" rx="11" ry="6" stroke="none" fill="#ffb7a5" />
      <ellipse cx="117" cy="92" rx="11" ry="6" fill="#ffb7a5" stroke="none" />
      {mode === "happy" ? (
        <path d="M43 84q5-10 11 0m46 0q5-10 11 0" fill="none" strokeWidth="4" />
      ) : (
        <g fill="#382d42">
          <ellipse cx="50" cy="81" rx="3.2" ry="5" />
          <ellipse cx="105" cy="81" rx="3.2" ry="5" />
        </g>
      )}
      <path d="M71 86q6 9 13 0" fill="none" />
      {book && (
        <>
          <path
            d="M37 99Q59 94 78 107Q94 94 119 99V136L78 146L37 136Z"
            fill="white"
          />
          <path d="M32 101L78 112L124 101V140L78 151L32 140Z" fill="#ab92f0" />
          <path d="M78 112V150L124 140V101Z" fill="#9274e2" />
          <path
            d="M101 111Q99 122 91 123Q100 126 101 132Q103 123 111 121Q103 120 101 111"
            fill="#fff2ad"
            stroke="none"
          />
        </>
      )}
      {basket && (
        <>
          <path
            d="M49 117L35 72L55 67L67 111M92 108Q116 48 128 72Q136 86 114 116"
            fill="#f8b661"
          />
          <path d="M54 110Q40 82 64 85Q81 62 89 107" fill="#8bc576" />
          <path d="M27 102H131L119 148H39Z" fill="#e6b068" />
          <path
            d="M37 116H123M46 132H117M60 111L62 139M96 111L94 139"
            stroke="#985342"
          />
        </>
      )}
      {mode !== "head" && (
        <path
          d="M28 112C50 103 53 129 31 127M130 112C107 102 106 127 127 127"
          fill="#fffaf1"
        />
      )}
    </g>
  );
}
export function Spark({ x, y, s = 1, color = "currentColor" }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${s})`}
      d="M0-11Q1-1 8 0Q1 1 0 11Q-1 1-8 0Q-1-1 0-11"
      fill={color}
    />
  );
}
export function Mini({ mode = "happy", size = 92 }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size * 0.85}
      viewBox="-27 -6 214 180"
    >
      <ellipse cx="80" cy="146" rx="80" ry="10" fill="#735fa0" opacity=".17" />
      <Buddy mode={mode} />
      <Spark x={-6} y={56} color="#eba038" />
      <Spark x={163} y={27} color="#ae8fea" />
      <Spark x={178} y={53} s={0.55} color="#eba038" />
    </svg>
  );
}
function Flower({ x, y, s, fill }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M0 14Q3 7 0 0" stroke="#3d7969" strokeWidth="1.5" fill="none" />
      {[0, 72, 144, 216, 288].map((r) => (
        <ellipse
          key={r}
          cy="-4"
          rx="2.7"
          ry="4.3"
          fill={fill}
          transform={"rotate(" + r + ")"}
        />
      ))}
      <circle r="2.8" fill="#ffbc44" />
    </g>
  );
}
export function Scene({ mode = "book" }) {
  return (
    <svg
      className="scene"
      aria-hidden="true"
      viewBox="0 0 390 280"
      preserveAspectRatio="xMidYMax slice"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="var(--sky)" />
          <stop offset=".63" stopColor="var(--horizon)" />
        </linearGradient>
        <linearGradient id="grass" x2=".2" y2="1">
          <stop stopColor="var(--hill)" />
          <stop offset="1" stopColor="var(--meadow)" />
        </linearGradient>
        <filter id="grain">
          <feTurbulence
            type="fractalNoise"
            baseFrequency=".72"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
      </defs>
      <path fill="url(#sky)" d="M0 0H390V280H0Z" />
      <g className="day">
        <circle cx="304" cy="96" r="33" fill="#ffda83" />
        <circle
          cx="304"
          cy="96"
          r="39"
          stroke="#ffdb84"
          fill="none"
          strokeDasharray="2 8"
          strokeWidth="5"
        />
      </g>
      <g className="night" fill="#ffe6aa">
        <path d="M316 64A32 32 0 1 0 342 110A33 33 0 0 1 316 64" />
        {Array.from({ length: 35 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 71) % 390}
            cy={(i * i * 13) % 146}
            r={(i % 3) * 0.35 + 0.6}
          />
        ))}
      </g>
      <g fill="var(--cloud)">
        <path d="M-12 121Q-7 108 17 107C17 84 56 77 66 107Q88 101 96 118Q121 119 120 127H-12Z" />
        <path d="M271 132Q277 116 297 119C301 97 336 96 341 118Q364 116 369 131Z" />
        <path
          transform="translate(12 10) scale(.84 1)"
          d="M75 68Q79 61 88 61Q96 42 111 61Q124 60 127 68Z"
        />
      </g>
      <path
        d="M0 169Q65 125 148 164Q200 190 268 154Q328 121 390 149V280H0Z"
        fill="var(--far)"
      />
      <path
        d="M0 140Q72 133 194 201Q243 202 318 168Q371 145 390 150V280H0"
        fill="var(--near)"
      />
      <path
        d="M0 188Q62 166 130 195T275 191Q338 168 390 167V280H0"
        fill="var(--hill)"
      />
      <path d="M0 222C109 183 243 214 390 185V280H0Z" fill="url(#grass)" />
      <g
        style={{ mixBlendMode: "soft-light" }}
        opacity=".37"
        filter="url(#grain)"
      >
        <path d="M0 0H390V280H0Z" />
      </g>
      <g fill="var(--leaf)">
        {[1, -1].map((n) => (
          <g key={n} transform={n < 0 ? "translate(390 5) scale(-1 1)" : ""}>
            <path d="M0 239Q36 186 18 162Q4 165 17 207Q28 166 46 176Q54 192 25 215Q57 191 60 204Q64 215 30 226ZM74 226Q59 198 71 200Q80 200 79 216Q85 196 92 201Q95 207 74 226" />
          </g>
        ))}
      </g>
      {[
        [17, 191, 0.85],
        [39, 214, 1.15],
        [63, 186, 0.72],
        [96, 204, 0.55],
        [361, 190, 1.1],
        [336, 214, 0.9],
        [310, 181, 0.65],
        [284, 206, 0.72],
        [29, 163, 0.6],
        [373, 214, 0.6],
      ].map(([x, y, s], i) => (
        <Flower key={i} {...{ x, y, s }} fill={i % 3 ? "#fff9e7" : "#ffd269"} />
      ))}
      <path
        d="M115 103q5-3 10 3q1-7 7-7M93 85q4-2 7 2q1-5 6-5"
        stroke="var(--bird)"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />
      <g opacity=".65" fill="var(--leaf)">
        {[
          [60, 239],
          [111, 225],
          [78, 172],
          [275, 230],
          [309, 212],
          [350, 161],
          [224, 233],
          [42, 162],
          [295, 178],
        ].map(([x, y]) => (
          <path
            key={x}
            transform={"translate(" + x + " " + y + ")"}
            d="M0 0q-5-9-7-8Q-9-5 0 0Q1-8 5-7Q6-4 0 0"
          />
        ))}
      </g>
      <ellipse cx="195" cy="219" rx="76" ry="9" fill="#231e57" opacity=".16" />
      <g className="reader" transform="translate(122 78) scale(.92)">
        <Buddy mode={mode} />
      </g>
      <g fill="var(--shine)" color="var(--shine)">
        <Spark x={114} y={146} />
        <Spark x={96} y={157} s={0.55} />
        <Spark x={268} y={104} />
        <Spark x={254} y={85} s={0.55} />
      </g>
    </svg>
  );
}
