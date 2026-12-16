/**
 * The home page's drawings (design council 2026-11-16, take G "Drawn by hand",
 * picked by Scott). Ported from the prototype's inline SVG, line for line.
 *
 * One hand draws everything: a 2.2 stroke, round caps, an offset fill under
 * each shape, and a light turbulence filter so no line is ruler-straight. The
 * classes (`g-i` ink, `g-f*` fills, `g-ib` the AI's blue) and their colours
 * live in `home.css` under `.drawn`, so the drawings follow the theme.
 *
 * The small blue spark is "your AI" everywhere on the page. It names no AI
 * product. `DrawingDefs` is rendered once per page: it holds the filters and
 * the spark, and every drawing below refers to them by id.
 *
 * Every drawing is decoration (`aria-hidden`): the words beside each one say
 * the same thing.
 */

type DrawingProps = { className?: string };

const SPARK_LINE = {
  fill: "none",
  stroke: "var(--draw-ai)",
  strokeWidth: 2.2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const cls = (extra?: string) => (extra ? `drawn ${extra}` : "drawn");

export function DrawingDefs() {
  return (
    <svg
      width="0"
      height="0"
      className="drawn-defs"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <filter id="fh-rough" x="-8%" y="-8%" width="116%" height="116%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.045"
            numOctaves="2"
            seed="7"
            result="n"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="n"
            scale="2.6"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
        <filter id="fh-rough-b" x="-3%" y="-12%" width="106%" height="124%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.018"
            numOctaves="2"
            seed="3"
            result="n"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="n"
            scale="3.2"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
        {/* The spark ("your AI"). Styled inline, not by class: a `<use>` copy
            inherits from where it is used, but stylesheet classes do not reach
            it, so the colours come through the inherited --draw-* values. */}
        <symbol id="fh-bud" viewBox="-27 -27 54 54" overflow="visible">
          <path
            style={{ fill: "var(--draw-ai-fill)" }}
            transform="translate(2.500 2.500)"
            d="M0-22C5-10 10-5 22 0 10 5 5 10 0 22-5 10-10 5-22 0-10-5-5-10 0-22Z"
          />
          <path
            style={SPARK_LINE}
            d="M0-22C5-10 10-5 22 0 10 5 5 10 0 22-5 10-10 5-22 0-10-5-5-10 0-22Z"
          />
          <circle
            style={{ fill: "var(--draw-ai)" }}
            cx="-4.500"
            cy="-1.500"
            r="1.700"
          />
          <circle
            style={{ fill: "var(--draw-ai)" }}
            cx="4.500"
            cy="-1.500"
            r="1.700"
          />
          <path
            style={{ ...SPARK_LINE, strokeWidth: 1.7 }}
            d="M-3.500 4q3.500 3 7 0"
          />
        </symbol>{" "}
        <symbol id="fh-quiet" viewBox="-27 -27 54 54" overflow="visible">
          <path
            style={{ fill: "var(--draw-ai-fill)" }}
            transform="translate(2.500 2.500)"
            d="M0-22C5-10 10-5 22 0 10 5 5 10 0 22-5 10-10 5-22 0-10-5-5-10 0-22Z"
          />
          <path
            style={SPARK_LINE}
            d="M0-22C5-10 10-5 22 0 10 5 5 10 0 22-5 10-10 5-22 0-10-5-5-10 0-22Z"
          />
          <circle
            style={{ fill: "var(--draw-ai)" }}
            cx="-4.500"
            cy="-3.000"
            r="1.700"
          />
          <circle
            style={{ fill: "var(--draw-ai)" }}
            cx="4.500"
            cy="-3.000"
            r="1.700"
          />
          <path style={{ ...SPARK_LINE, strokeWidth: 1.7 }} d="M-3.500 5h7" />
        </symbol>
      </defs>
    </svg>
  );
}

/** In the dark Connect band: the spark plugging into the Family History tag. */
export function ConnectDrawing({ className }: DrawingProps) {
  return (
    <svg
      className={cls(className)}
      viewBox="0 0 200 92"
      aria-hidden="true"
      focusable="false"
    >
      <g filter="url(#fh-rough)">
        <g transform="translate(34 44) scale(1.25)">
          <path
            className="g-bf"
            transform="translate(2.500 2.500)"
            d="M0-22C5-10 10-5 22 0 10 5 5 10 0 22-5 10-10 5-22 0-10-5-5-10 0-22Z"
          />
          <path
            className="g-bi"
            d="M0-22C5-10 10-5 22 0 10 5 5 10 0 22-5 10-10 5-22 0-10-5-5-10 0-22Z"
          />
          <circle className="g-be" cx="-4.500" cy="-1.500" r="1.700" />
          <circle className="g-be" cx="4.500" cy="-1.500" r="1.700" />
          <path
            className="g-bi"
            style={{ strokeWidth: "1.5" }}
            d="M-3.500 4q3.500 3 7 0"
          />
        </g>
        <path className="g-bi" d="M60 52C76 74 92 26 112 46" />
        <path
          className="g-bi"
          d="M112 39h11v14h-11ZM123 42.500h6M123 49.500h6"
        />
        <circle className="g-bt" cx="165" cy="48" r="30" />
        <circle className="g-bs" cx="165" cy="48" r="23" />
        <path className="g-bs" d="M175 36l-5 18-15 8 5-18Z" />
      </g>
    </svg>
  );
}
