import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { compareRgba, type ImageComparison } from './imageCompare';
import { trapDialogFocus } from './dialogFocus';

interface LoadedImage { name: string; width: number; height: number; pixels: Uint8ClampedArray }

async function readImage(file: File): Promise<LoadedImage> {
  const image = await createImageBitmap(file);
  try {
    if (image.width * image.height > 16_000_000) throw new Error('이미지는 1,600만 픽셀 이하여야 합니다.');
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('이미지를 읽을 수 없습니다.');
    context.drawImage(image, 0, 0);
    return { name: file.name, width: image.width, height: image.height, pixels: context.getImageData(0, 0, image.width, image.height).data };
  } finally { image.close(); }
}

export function ImageComparePanel({ onClose }: { onClose: () => void }): JSX.Element {
  const returnFocus = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const close = (): void => { onClose(); returnFocus.current?.focus(); };
  const [reference, setReference] = useState<LoadedImage | null>(null);
  const [actual, setActual] = useState<LoadedImage | null>(null);
  const [tolerance, setTolerance] = useState(8);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ImageComparison | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const read = async (event: ChangeEvent<HTMLInputElement>, set: (image: LoadedImage | null) => void): Promise<void> => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    try { set(await readImage(file)); setError(''); } catch { set(null); setError('이미지를 읽지 못했습니다. PNG 또는 JPEG 파일과 크기를 확인하세요.'); }
  };
  useEffect(() => {
    if (!reference || !actual) { setResult(null); return; }
    if (reference.width !== actual.width || reference.height !== actual.height) { setResult(null); setError('두 이미지의 가로·세로 크기가 같아야 합니다.'); return; }
    setError(''); setResult(compareRgba(reference.pixels, actual.pixels, tolerance));
  }, [reference, actual, tolerance]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !reference || !result) return;
    canvas.width = reference.width; canvas.height = reference.height;
    canvas.getContext('2d')?.putImageData(new ImageData(result.diff as Uint8ClampedArray<ArrayBuffer>, reference.width, reference.height), 0, 0);
  }, [reference, result]);
  return <div className="modal-backdrop" onPointerDown={close}><section className="import-modal compare-modal" role="dialog" aria-modal="true" aria-label="화면 비교" onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => { trapDialogFocus(event); if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
    <header><strong>화면 비교</strong><button autoFocus aria-label="닫기" onClick={close}>×</button></header>
    <p>같은 화면 크기로 캡처한 기준과 결과를 선택하세요. 파일은 이 브라우저에서만 읽습니다.</p>
    <label className="field full"><span>기준 이미지 {reference ? `· ${reference.name}` : ''}</span><input type="file" accept="image/png,image/jpeg" onChange={(event) => void read(event, setReference)} /></label>
    <label className="field full"><span>결과 이미지 {actual ? `· ${actual.name}` : ''}</span><input type="file" accept="image/png,image/jpeg" onChange={(event) => void read(event, setActual)} /></label>
    <label className="field full"><span>채널별 허용 오차 (0–255)</span><input type="number" min="0" max="255" value={tolerance} onChange={(event) => setTolerance(Math.min(255, Math.max(0, Number(event.target.value) || 0)))} /></label>
    {error ? <p role="alert" className="import-notice">{error}</p> : null}
    {result && reference ? <><p role="status">{reference.width}×{reference.height} · 다른 픽셀 {result.changed.toLocaleString()} / {result.total.toLocaleString()} ({(result.changed / result.total * 100).toFixed(2)}%) · 최대 차이 {result.maxDifference}</p><canvas className="compare-preview" ref={canvasRef} aria-label="빨간색으로 표시된 차이 이미지" /><footer><button onClick={() => { const link = document.createElement('a'); link.href = canvasRef.current!.toDataURL('image/png'); link.download = 'screen-diff.png'; link.click(); }}>차이 이미지 저장</button></footer></> : null}
  </section></div>;
}
