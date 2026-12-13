import type { Component, DesignDocument, Token, TokenType } from './model';
import { NumberField } from './panels';
import { fontAvailable } from './glyphs';
import { useEffect, useState } from 'react';

interface AssetsPanelProps {
  doc: DesignDocument;
  missingAssets: ReadonlySet<string>;
  onSelectMissing: (pageId: string, nodeId: string) => void;
  onChangeMode: (mode: 'light' | 'dark') => void;
  onInsert: (componentId: string) => void;
  onAddToken: (type: TokenType) => void;
  onChangeToken: (token: Token) => void;
  onDeleteToken: (id: string) => void;
}

/** 컴포넌트 목록(variant는 세트별로 묶음)과 디자인 토큰 목록. 컴포넌트를 누르면 인스턴스를 캔버스에 넣는다. */
export function AssetsPanel({ doc, missingAssets, onSelectMissing, onChangeMode, onInsert, onAddToken, onChangeToken, onDeleteToken }: AssetsPanelProps): JSX.Element {
  const [, refreshFonts] = useState(0);
  useEffect(() => {
    if (!document.fonts) return;
    const refresh = (): void => refreshFonts((version) => version + 1);
    document.fonts.addEventListener('loadingdone', refresh); document.fonts.addEventListener('loadingerror', refresh);
    return () => { document.fonts.removeEventListener('loadingdone', refresh); document.fonts.removeEventListener('loadingerror', refresh); };
  }, []);
  const groups = new Map<string, Component[]>();
  for (const component of Object.values(doc.components)) groups.set(component.setId ?? component.id, [...(groups.get(component.setId ?? component.id) ?? []), component]);
  const tokens = Object.values(doc.tokens).sort((a, b) => a.name.localeCompare(b.name));
  const missingNodes = doc.pages.flatMap((page) => Object.values(page.objects).filter((node) => node.fills.some((paint) => paint.type === 'image' && missingAssets.has(paint.assetId))).map((node) => ({ page, node })));
  const missingFonts = [...new Set(doc.pages.flatMap((page) => Object.values(page.objects).flatMap((node) => node.type === 'text' && node.fontFamily ? [node.fontFamily] : [])))].filter((family) => !fontAvailable(family));
  return (
    <div className="layer-list assets">
      {missingNodes.length ? <section className="prototype-warnings" aria-label="누락된 이미지"><strong>누락된 이미지 ({missingNodes.length}개 요소)</strong><p>요소를 선택한 뒤 오른쪽 채우기에서 이미지를 다시 선택하세요.</p><ul>{missingNodes.map(({ page, node }) => <li key={`${page.id}:${node.id}`}><button onClick={() => onSelectMissing(page.id, node.id)}>{page.name} / {node.name}</button></li>)}</ul></section> : null}
      {missingFonts.length ? <section className="prototype-warnings" aria-label="글꼴 확인"><strong>글꼴 확인 필요</strong><p>이 브라우저에서 찾지 못한 글꼴입니다. 윤곽이 없는 글자는 대체 글꼴로 표시될 수 있습니다.</p><ul>{missingFonts.map((family) => <li key={family}>{family}</li>)}</ul></section> : null}
      <div className="assets-heading"><strong>컴포넌트</strong><span>{groups.size}</span></div>
      {groups.size === 0 ? <p className="empty">프레임을 고르고 '컴포넌트 만들기'를 누르세요.</p> : [...groups.values()].map((members) => (
        <div className="asset-group" key={members[0]!.setId ?? members[0]!.id}>
          <div className="asset-name">{members[0]!.setId ? '⧉' : '◆'} {members[0]!.name}</div>
          {members.map((component) => (
            <button key={component.id} className="asset-item" title="인스턴스 넣기" onClick={() => onInsert(component.id)}>
              {component.variant ? Object.entries(component.variant).map(([key, value]) => `${key}=${value}`).join(', ') : '인스턴스 넣기'}
            </button>
          ))}
        </div>
      ))}
      <div className="assets-heading"><strong>토큰</strong>
        <span className="asset-actions"><button onClick={() => onAddToken('color')}>+ 색</button><button onClick={() => onAddToken('number')}>+ 숫자</button></span>
      </div>
      <label className="field full token-mode"><span>미리보기 모드</span><select value={doc.tokenMode ?? 'light'} onChange={(event) => onChangeMode(event.target.value as 'light' | 'dark')}><option value="light">라이트</option><option value="dark">다크</option></select></label>
      {tokens.length === 0 ? <p className="empty">색·숫자 토큰을 만들면 속성에 연결할 수 있습니다.</p> : tokens.map((token) => {
        const value = doc.tokenMode === 'dark' ? token.darkValue ?? token.value : token.value;
        const updateValue = (next: string | number): void => onChangeToken(doc.tokenMode === 'dark' ? { ...token, darkValue: next } : { ...token, value: next });
        return (
        <div className="token-row" key={token.id}>
          {token.type === 'color'
            ? <input type="color" aria-label={`${token.name} 값`} value={/^#[0-9a-f]{6}/i.test(String(value)) ? String(value).slice(0, 7) : '#000000'} onChange={(event) => updateValue(`${event.target.value}${String(value).slice(7)}`)} />
            : <NumberField value={Number(value)} onCommit={updateValue} />}
          <input aria-label="토큰 이름" value={token.name} onChange={(event) => onChangeToken({ ...token, name: event.target.value })} />
          {doc.tokenMode === 'dark' && token.darkValue !== undefined ? <button className="icon-button" aria-label={`${token.name} 다크 값 초기화`} title="라이트 값을 사용" onClick={() => onChangeToken({ ...token, darkValue: undefined })}>↺</button> : null}
          <button className="icon-button" aria-label={`${token.name} 삭제`} title="토큰 삭제" onClick={() => onDeleteToken(token.id)}>−</button>
        </div>
      ); })}
    </div>
  );
}
