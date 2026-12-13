import type { ImportReport } from './figmaImport';

const KIND_LABEL: Record<string, string> = {
  'override-target-missing': 'override 대상 없음',
  'override-target-hidden': 'override 대상이 숨겨짐',
  'shape-approximated': '도형 근사',
  'paint-unsupported': '지원하지 않는 채우기',
  'paint-approximated': '근사한 채우기',
  'stroke-unsupported': '지원하지 않는 선',
  'effect-unsupported': '지원하지 않는 효과',
  'image-missing': '이미지 없음',
  'image-crop': '이미지 자르기 무시',
  'image-adjust-approximated': '근사한 그림 색 보정',
  'image-adjust-unsupported': '무시한 그림 색 보정',
  'text-approximated': '텍스트 근사',
  'instance-unresolved': '펼치지 못한 인스턴스'
};

/** 결과 누락과 근사 표현을 구분해 사용자가 먼저 확인할 항목을 찾게 한다. */
export function issuePriority(kind: string): 'missing' | 'approximate' {
  return kind.endsWith('-approximated') ? 'approximate' : 'missing';
}

/** 가져오기 보고서. 종류별로 묶어 노드 id와 원인을 보여주고, 전체를 JSON으로 내려받게 한다. */
export function ImportReportModal({ report, onClose, onDownload, canSelect, onSelect }: { report: ImportReport; onClose: () => void; onDownload: () => void; canSelect: (id: string) => boolean; onSelect: (id: string) => void }): JSX.Element {
  const groups = new Map<string, ImportReport['issues']>();
  for (const item of report.issues) groups.set(item.kind, [...(groups.get(item.kind) ?? []), item]);
  const ordered = [...groups].sort(([a], [b]) => Number(issuePriority(a) === 'approximate') - Number(issuePriority(b) === 'approximate'));
  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <section className="import-modal report-modal" role="dialog" aria-modal="true" aria-label="가져오기 보고서" onPointerDown={(event) => event.stopPropagation()}>
        <header><strong>가져오기 보고서</strong><button aria-label="닫기" onClick={onClose}>×</button></header>
        <div className="report-body">
          <p>{report.imported}개 요소 · 인스턴스 {report.expandedInstances}개 펼침 · override {report.appliedOverrides}개 적용, {report.unappliedOverrides}개 미적용 · 도형 {report.approximatedShapes}개 근사 · 보고 항목 {report.issues.length}개</p>
          <p>메인 컴포넌트 {report.components}개(Components 페이지) · 연결한 인스턴스 {report.linkedInstances}개 · 스타일·변수에서 만든 토큰 {report.tokens}개</p>
          {report.issues.length ? <p>문제 항목을 확인하세요. 문서에서 찾을 수 있는 요소는 선택 버튼으로 이동할 수 있습니다.</p> : <p>보고된 가져오기 문제가 없습니다.</p>}
          {ordered.map(([kind, items]) => (
            <div className="report-group" key={kind}>
              <h3>{issuePriority(kind) === 'missing' ? '확인 필요' : '근사 표현'} · {KIND_LABEL[kind] ?? kind} ({items.length})</h3>
              <ul>{items.slice(0, 50).map((item, index) => <li key={index}><code>{item.nodeId}</code> {item.name}: {item.detail} {canSelect(item.nodeId) ? <button onClick={() => onSelect(item.nodeId)} aria-label={`${item.name} 요소 선택`}>요소 선택</button> : null}</li>)}</ul>
              {items.length > 50 ? <p>외 {items.length - 50}개는 JSON 보고서에 있습니다.</p> : null}
            </div>
          ))}
        </div>
        <footer><button onClick={onDownload}>JSON 보고서 저장</button><button className="primary" onClick={onClose}>닫기</button></footer>
      </section>
    </div>
  );
}
