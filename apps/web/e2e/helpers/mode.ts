/** 시연 영상 녹화 모드(`pnpm demo:video`가 PPR_E2E_VIDEO=1로 켬). caption·guide·human이 함께 씀 */
export const videoMode = (): boolean => process.env.PPR_E2E_VIDEO === '1';
