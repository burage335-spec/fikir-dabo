import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

interface BarcodeSvgProps {
  value: string;
  format?: string;
  height?: number;
  width?: number;
}

export function BarcodeSvg({ value, format = 'CODE128', height = 42, width = 1.6 }: BarcodeSvgProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || !value) return;
    const isEan13 = format === 'EAN13' && /^\d{12,13}$/.test(value);
    try {
      JsBarcode(svgRef.current, value, {
        format: isEan13 ? 'EAN13' : 'CODE128',
        width,
        height,
        displayValue: true,
        fontSize: 11,
        font: 'IBM Plex Mono, monospace',
        margin: 4,
        background: '#ffffff',
        lineColor: '#1F1713',
      });
    } catch {
      try {
        JsBarcode(svgRef.current, value, {
          format: 'CODE128',
          width,
          height,
          displayValue: true,
          fontSize: 11,
          margin: 4,
          background: '#ffffff',
          lineColor: '#1F1713',
        });
      } catch {
        // Ignore invalid value
      }
    }
  }, [value, format, height, width]);

  return <svg ref={svgRef} className="max-w-full" />;
}
