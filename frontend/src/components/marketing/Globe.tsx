/** Points on the globe's face, and the routes drawn between them. */
const POINTS = [
    [-108, -62], [-62, 58], [-8, -92], [18, 12], [84, -48], [104, 62], [32, 112], [-124, 22],
] as const;
const ROUTES = [[0, 2], [2, 4], [7, 3], [3, 5], [1, 6], [2, 3]] as const;

/**
 * A line-drawn globe with records travelling between places. It marks no
 * country on purpose: Acredia works the same everywhere.
 */
export function Globe({ className }: { className?: string }) {
    return (
        <svg viewBox="-180 -180 360 360" fill="none" aria-hidden="true" className={className}>
            <circle r="160" fill="var(--navy-800)" />
            <g stroke="#fff" strokeOpacity="0.2" transform="rotate(-18)">
                <circle r="160" />
                {[40, 85, 125, 150].map((rx) => <ellipse key={rx} rx={rx} ry="160" />)}
                <path d="M0-160V160" />
                {[-120, -80, -40, 0, 40, 80, 120].map((y) => {
                    const half = Math.round(Math.sqrt(160 ** 2 - y ** 2));
                    return <path key={y} d={`M${-half} ${y}Q0 ${y + 26} ${half} ${y}`} />;
                })}
            </g>
            <g stroke="var(--gold-400)" strokeWidth="2" strokeLinecap="round">
                {ROUTES.map(([from, to], i) => {
                    const [x1, y1] = POINTS[from];
                    const [x2, y2] = POINTS[to];
                    return (
                        <path
                            key={i}
                            className="globe-route"
                            pathLength={100}
                            d={`M${x1} ${y1}Q${(x1 + x2) / 2} ${Math.min(y1, y2) - 34} ${x2} ${y2}`}
                            style={{ animationDelay: `${i * 0.9}s` }}
                        />
                    );
                })}
            </g>
            <g fill="var(--gold-400)">
                {POINTS.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="4.5" />)}
            </g>
        </svg>
    );
}
