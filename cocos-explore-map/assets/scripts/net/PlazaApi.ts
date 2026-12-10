import { FunApi, FunHttpError } from './FunApi';

export type PlazaAdmission = { wsUrl: string; token: string; roomId: string };
export type PlazaJoinResult = PlazaAdmission | { offline: true };

// profile-api allows 12 seconds to replace a prior session and find a seat.
const admissionTimeoutMs = 15_000;

export class PlazaApi extends FunApi {
  async join(preferRoomId?: string): Promise<PlazaJoinResult> {
    const reply = await this.request<Record<string, unknown>>('/api/plaza/join', preferRoomId ? { preferRoomId } : {}, admissionTimeoutMs);
    if (reply.offline === true) return { offline: true };
    const { wsUrl, token, roomId } = reply;
    if (typeof wsUrl !== 'string' || !/^wss?:\/\/[^\s]+$/i.test(wsUrl) ||
        typeof token !== 'string' || !token || typeof roomId !== 'string' || !roomId) {
      throw new FunHttpError(0, 'INVALID_RESPONSE');
    }
    return { wsUrl, token, roomId };
  }

  async backgroundLeaveSeconds(): Promise<number> {
    const config = await this.request<{ plaza?: { backgroundLeaveSeconds?: number } }>('/api/config');
    const seconds = config.plaza?.backgroundLeaveSeconds;
    if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds <= 0) {
      throw new FunHttpError(0, 'INVALID_RESPONSE');
    }
    return seconds;
  }
}
