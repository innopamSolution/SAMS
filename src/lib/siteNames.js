// 사이트 이름 변경 대응: '성수 클러스터' → '크래프톤 캠퍼스'.
// 서버에 이미 저장된 메모·공개 여부·수정 내용·상세 정보 매칭은 예전 이름이 키라서, 화면에 보이는 이름만 바꾸고 저장 키는 예전 이름을 그대로 쓴다.
export const CLUSTER_NAME = '크래프톤 캠퍼스';
const CLUSTER_LEGACY = '성수 클러스터';
export const legacySpace = (name) => (name === CLUSTER_NAME ? CLUSTER_LEGACY : name); // 저장 키·엑셀 매칭용
export const currentSpace = (name) => (name === CLUSTER_LEGACY ? CLUSTER_NAME : name); // 예전에 저장된 값을 새 이름으로
