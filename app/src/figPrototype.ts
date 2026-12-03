import type { FigNode } from 'openfig-core';
import type { Interaction, InteractionAction, InteractionTrigger } from './model.ts';

/**
 * Figma 프로토타입 연결(kiwi prototypeInteractions)을 문서의 interactions로 옮긴다.
 * REST의 interactions는 figmaRest가 같은 kiwi 모양으로 바꿔 넘기므로 규칙은 여기 하나다.
 * 이동·오버레이 목적지는 Figma 노드 id 그대로 두고, 가져오기가 끝난 뒤 가져온 화면에 있는지 확인한다(resolveDestinations).
 */
interface Guid { sessionID: number | string; localID: number | string }
interface FigAction { connectionType?: string; navigationType?: string; transitionNodeID?: Guid; connectionURL?: string }
interface FigInteraction { event?: { interactionType?: string; transitionTimeout?: number }; actions?: FigAction[]; isDeleted?: boolean }

const TRIGGERS: Record<string, InteractionTrigger> = {
  ON_CLICK: 'click', ON_PRESS: 'click', MOUSE_UP: 'click',
  ON_HOVER: 'mouse-enter', MOUSE_ENTER: 'mouse-enter',
  MOUSE_LEAVE: 'mouse-leave',
  AFTER_TIMEOUT: 'after-delay'
};

/** 옮기지 않는 연결의 종류. 보고에 그대로 쓴다. */
const SKIPPED_NAVIGATION: Record<string, string> = {
  SWAP_STATE: 'variant 상태 바꿈(컴포넌트의 Hover·Pressed 상태로 내보냄)',
  CHANGE_TO: 'variant 상태 바꿈(컴포넌트의 Hover·Pressed 상태로 내보냄)',
  SCROLL_TO: '스크롤 이동'
};

const guidKey = (guid: Guid | undefined): string | undefined => guid ? `${guid.sessionID}:${guid.localID}` : undefined;

function actionOf(action: FigAction): InteractionAction | string {
  switch (action.connectionType) {
    case 'BACK': return { type: 'back' };
    case 'CLOSE': return { type: 'close-overlay' };
    case 'URL': return action.connectionURL ? { type: 'open-url', url: action.connectionURL } : 'URL 없는 링크';
    case 'INTERNAL_NODE': {
      const skipped = SKIPPED_NAVIGATION[action.navigationType ?? ''];
      if (skipped) return skipped;
      const destination = guidKey(action.transitionNodeID);
      if (!destination) return '목적지 없는 연결';
      if (action.navigationType === 'OVERLAY') return { type: 'open-overlay', destination, position: 'center', closeOnOutside: true, background: false };
      return { type: 'navigate', destination };
    }
    default: return `동작 없음(${action.connectionType ?? '알 수 없음'})`;
  }
}

/** 노드의 연결. skipped는 옮기지 못한 연결의 이유(종류별 문구)다. */
export function figInteractions(node: FigNode): { interactions: Interaction[]; skipped: string[] } {
  const raw = (node as { prototypeInteractions?: FigInteraction[] }).prototypeInteractions;
  const interactions: Interaction[] = [];
  const skipped: string[] = [];
  for (const item of raw ?? []) {
    if (item.isDeleted) continue;
    const type = item.event?.interactionType ?? '';
    const trigger = TRIGGERS[type];
    if (!trigger) { skipped.push(`지원하지 않는 트리거(${type || '없음'})`); continue; }
    for (const action of item.actions ?? []) {
      const converted = actionOf(action);
      if (typeof converted === 'string') { skipped.push(converted); continue; }
      interactions.push({ trigger, ...(trigger === 'after-delay' ? { delay: Math.round((item.event?.transitionTimeout ?? 0) * 1000) } : {}), action: converted });
    }
  }
  return { interactions, skipped };
}

/** 이동·오버레이 목적지가 있는 동작의 목적지 id. */
export function destinationOf(action: InteractionAction): string | undefined {
  return action.type === 'navigate' || action.type === 'open-overlay' || action.type === 'toggle-overlay' ? action.destination : undefined;
}
