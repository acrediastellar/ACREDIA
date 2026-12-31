import QRCode from 'qrcode';

/**
 * A working QR code drawn as one SVG path. Server Components only: the QR
 * library then never reaches the browser.
 */
export function QrMark({ value, className, label }: { value: string; className?: string; label: string }) {
    const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' });
    let path = '';
    for (let y = 0; y < modules.size; y++) {
        for (let x = 0; x < modules.size; x++) {
            if (modules.get(y, x)) path += `M${x} ${y}h1v1h-1z`;
        }
    }
    return (
        <svg viewBox={`-2 -2 ${modules.size + 4} ${modules.size + 4}`} className={className} role="img" aria-label={label} shapeRendering="crispEdges">
            <rect x="-2" y="-2" width="100%" height="100%" fill="#fff" />
            <path d={path} fill="#0a2540" />
        </svg>
    );
}
