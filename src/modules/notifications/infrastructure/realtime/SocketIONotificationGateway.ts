import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import type { IAuthTokenPort } from '../../../auth/application/ports/AuthPorts.js';
import { tokenService } from '../../../../infrastructure/auth/TokenService.js';
import type { RealtimeNotifierPort } from '../../application/ports/RealtimeNotifierPort.js';
import type { RecipientRole } from '../../domain/entities/EmailJob.js';
import { normalizeUserToRecipientRole } from '../../domain/entities/Notification.js';
import { logger } from '../../../../shared/logger/Logger.js';

export type SocketCorsOrigin =
  | string
  | string[]
  | ((origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => void);

export interface SocketIONotificationGatewayDependencies {
  httpServer: HttpServer;
  frontendUrl?: string;
  corsOrigin?: SocketCorsOrigin;
  tokenPort?: IAuthTokenPort;
}

export interface SocketIONotificationGateway extends RealtimeNotifierPort {
  io: SocketIOServer;
  close(): Promise<void>;
}

const parseCookies = (cookieHeader?: string): Record<string, string> => {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
};

export const extractTokenFromSocket = (socket: Pick<Socket, 'handshake'>): string | undefined => {
  const cookies = parseCookies(socket.handshake.headers?.cookie);
  if (cookies.token) return cookies.token;

  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.trim()) {
    return authToken.startsWith('Bearer ') ? authToken.slice(7).trim() : authToken.trim();
  }

  const headerAuth = socket.handshake.headers?.authorization;
  if (typeof headerAuth === 'string' && headerAuth.startsWith('Bearer ')) {
    return headerAuth.slice(7).trim();
  }

  return undefined;
};

export const createSocketAuthMiddleware =
  (tokenPort: IAuthTokenPort = tokenService) =>
  (socket: Pick<Socket, 'handshake' | 'data'>, next: (err?: Error) => void): void => {
    const token = extractTokenFromSocket(socket);
    if (!token) {
      next(new Error('Unauthorized: authentication token missing'));
      return;
    }

    try {
      const decoded = tokenPort.verifyToken(token);
      if (!decoded?.id) {
        next(new Error('Unauthorized: invalid token payload'));
        return;
      }

      const recipientRole = normalizeUserToRecipientRole(decoded.role);
      socket.data.user = {
        id: decoded.id,
        role: decoded.role,
        recipientRole,
      };
      next();
    } catch {
      next(new Error('Unauthorized: invalid or expired token'));
    }
  };

export const getUserRoom = (userId: string): string => `user:${userId}`;
export const getRoleRoom = (role: RecipientRole): string => `role:${role}`;

export const createSocketIONotificationGateway = ({
  httpServer,
  frontendUrl,
  corsOrigin,
  tokenPort = tokenService,
}: SocketIONotificationGatewayDependencies): SocketIONotificationGateway => {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: corsOrigin ?? frontendUrl,
      credentials: true,
    },
    transports: ['polling', 'websocket'],
  });

  io.use(createSocketAuthMiddleware(tokenPort));

  io.on('connection', (socket) => {
    const user = socket.data.user as
      | { id: string; role: string; recipientRole: RecipientRole }
      | undefined;

    if (!user?.id) {
      socket.disconnect(true);
      return;
    }

    void socket.join(getUserRoom(user.id));
    void socket.join(getRoleRoom(user.recipientRole));

    logger.debug('Socket.IO client connected', {
      socketId: socket.id,
      userId: user.id,
      role: user.recipientRole,
    });

    socket.on('disconnect', (reason) => {
      logger.debug('Socket.IO client disconnected', {
        socketId: socket.id,
        userId: user.id,
        reason,
      });
    });
  });

  return {
    io,

    emitToUser(userId: string, event: string, payload: unknown): boolean {
      if (!userId) return false;
      io.to(getUserRoom(userId)).emit(event, payload);
      return true;
    },

    emitToRole(role: RecipientRole, event: string, payload: unknown): boolean {
      if (!role) return false;
      io.to(getRoleRoom(role)).emit(event, payload);
      return true;
    },

    async close(): Promise<void> {
      await new Promise<void>((resolve) => {
        io.close(() => resolve());
      });
    },
  };
};

export interface MutableRealtimeNotifier extends RealtimeNotifierPort {
  attach(target: RealtimeNotifierPort | null): void;
}

/**
 * Lazy proxy so application use cases can be wired in container.ts before httpServer binds.
 */
export const createMutableRealtimeNotifier = (): MutableRealtimeNotifier => {
  let active: RealtimeNotifierPort | null = null;

  return {
    attach(target: RealtimeNotifierPort | null) {
      active = target;
    },

    emitToUser(userId: string, event: string, payload: unknown): boolean {
      if (!active) return false;
      return active.emitToUser(userId, event, payload);
    },

    emitToRole(role: RecipientRole, event: string, payload: unknown): boolean {
      if (!active) return false;
      return active.emitToRole(role, event, payload);
    },
  };
};
