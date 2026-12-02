/**
 * 한글 음절을 국어의 로마자 표기법 글자로 옮긴다. 코드 이름(컴포넌트·클래스)에 한글 이름의 뜻을 남기려는 것이라
 * 음절마다 따로 옮기고 소리 이어짐(연음·자음 동화)은 적용하지 않는다. 받침은 대표음(ㄲ·ㅋ→k, ㅅ·ㅈ·ㅊ·ㅎ→t 등)으로 쓴다.
 */
const INITIALS = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const MEDIALS = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const FINALS = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];

const FIRST = 0xac00;
const LAST = 0xd7a3;

export function romanizeHangul(text: string): string {
  return text.replace(/[가-힣]/g, (syllable) => {
    const index = syllable.charCodeAt(0) - FIRST;
    if (index < 0 || index > LAST - FIRST) return syllable;
    return INITIALS[Math.floor(index / 588)]! + MEDIALS[Math.floor((index % 588) / 28)]! + FINALS[index % 28]!;
  });
}
