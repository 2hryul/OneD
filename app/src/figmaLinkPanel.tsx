import { useState } from 'react';
import type { FigDocument } from 'openfig-core';
import type { FigFrameEntry } from './figmaImport';
import { fetchFigmaFrame, FigmaPageLinkError, listFigmaFrames, parseFigmaLink, readFigmaLink, readFigmaToken, writeFigmaLink, writeFigmaToken } from './figmaRest';

const store = (pick: () => Storage): Storage | null => { try { return pick(); } catch { return null; } };

/**
 * Figma 링크와 개인 토큰으로 프레임을 가져오는 창. 링크에 node-id가 없으면 파일의 프레임 목록을 보여 준다.
 * 토큰은 Figma API 요청에만 쓰고, 기본으로 이 탭에만 둔다.
 */
export function FigmaLinkModal({ onImport, onClose }: { onImport: (fig: FigDocument, rootId: string) => Promise<void>; onClose: () => void }): JSX.Element {
  const session = store(() => window.sessionStorage);
  const local = store(() => window.localStorage);
  const saved = readFigmaToken(session, local);
  const [link, setLink] = useState(() => readFigmaLink(local));
  const [token, setToken] = useState(saved.token);
  const [remember, setRemember] = useState(saved.remembered);
  const [frames, setFrames] = useState<FigFrameEntry[] | null>(null);
  const [picked, setPicked] = useState('');
  const [step, setStep] = useState('');
  const [error, setError] = useState('');
  const busy = Boolean(step);

  const run = async (): Promise<void> => {
    const parsed = parseFigmaLink(link);
    if (!parsed) { setError('Figma 파일 링크를 넣으세요. 예: https://www.figma.com/design/<파일 키>/…?node-id=1-2'); return; }
    if (!token.trim()) { setError('개인 토큰을 넣으세요. 만드는 방법은 아래 안내를 보세요.'); return; }
    setError('');
    writeFigmaToken(session, local, token, remember);
    writeFigmaLink(local, link.trim());
    try {
      // 목록에서 고른 프레임이 링크의 node-id보다 먼저다. 페이지 링크면 링크의 id는 페이지라서 고른 프레임을 가져와야 한다.
      const nodeId = picked || parsed.nodeId;
      if (!nodeId) {
        setStep('프레임 목록 읽는 중');
        const listed = await listFigmaFrames(parsed, token.trim());
        setFrames(listed.frames);
        setPicked(listed.frames.length === 1 ? listed.frames[0]!.id : '');
        if (!listed.frames.length) setError('이 파일의 페이지 맨 위에 프레임이 없습니다. 가져올 노드를 Figma에서 고르고 링크를 복사하세요.');
        return;
      }
      const { fig } = await fetchFigmaFrame({ ...parsed, nodeId }, token.trim(), fetch, setStep);
      setStep('문서로 바꾸는 중');
      await onImport(fig, nodeId);
    } catch (failure) {
      if (failure instanceof FigmaPageLinkError) {
        setFrames(failure.frames);
        setPicked(failure.frames.length === 1 ? failure.frames[0]!.id : '');
      }
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally { setStep(''); }
  };

  const forget = (): void => { writeFigmaToken(session, local, '', false); setToken(''); setRemember(false); };
  const pages = frames ? [...new Set(frames.map((frame) => frame.page))] : [];

  return (
    <div className="modal-backdrop">
      <section className="import-modal figma-link-modal" aria-label="Figma 링크로 가져오기">
        <header><strong>Figma 링크로 가져오기</strong><button aria-label="닫기" onClick={onClose}>×</button></header>
        <label className="field full"><span>Figma 링크</span><input autoFocus placeholder="https://www.figma.com/design/…?node-id=1-2" value={link} onChange={(event) => { setLink(event.target.value); setFrames(null); setPicked(''); }} onKeyDown={(event) => { if (event.key === 'Enter') void run(); }} /></label>
        {frames && frames.length ? <label className="field full"><span>파일 안의 프레임 ({frames.length}개)</span><select value={picked} onChange={(event) => setPicked(event.target.value)}><option value="">프레임 고르기</option>{pages.map((page) => <optgroup key={page} label={page}>{frames.filter((frame) => frame.page === page).map((frame) => <option key={frame.id} value={frame.id}>{frame.name} · {frame.width}×{frame.height}</option>)}</optgroup>)}</select></label> : null}
        <label className="field full"><span>개인 토큰</span><input type="password" autoComplete="off" spellCheck={false} placeholder="figd_…" value={token} onChange={(event) => setToken(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void run(); }} /></label>
        <div className="figma-token-row">
          <label><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> 이 브라우저에 기억</label>
          {saved.token || token ? <button type="button" className="link-button" onClick={forget}>토큰 지우기</button> : null}
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {step ? <p className="import-progress" role="status">{step}…</p> : null}
        <small>Figma의 설정 → 보안 → 개인 액세스 토큰에서 <b>file_content:read</b> 권한으로 만든 토큰을 넣으세요. 토큰과 디자인은 이 브라우저와 Figma(api.figma.com) 사이에서만 오갑니다. 기억하지 않으면 탭을 닫을 때 지워집니다.</small>
        <footer><button onClick={onClose}>취소</button><button className="primary" disabled={busy || (Boolean(frames?.length) && !picked)} onClick={() => void run()}>{busy ? '가져오는 중…' : frames?.length || parseFigmaLink(link)?.nodeId ? '가져오기' : '불러오기'}</button></footer>
      </section>
    </div>
  );
}
