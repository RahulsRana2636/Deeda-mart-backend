import { Response } from 'express';

export const httpOk = <T>(res: Response, data?: T, message?: string): Response => {
  if (message && data !== undefined) {
    return res.status(200).json({ message, data });
  }
  if (data !== undefined) {
    return res.status(200).json(data);
  }
  return res.status(200).json({ message: message || 'Success' });
};

export const httpCreated = <T>(res: Response, data?: T, message?: string): Response => {
  if (message && data !== undefined) {
    return res.status(201).json({ message, data });
  }
  if (data !== undefined) {
    return res.status(201).json(data);
  }
  return res.status(201).json({ message: message || 'Created' });
};

export const httpNoContent = (res: Response): Response => {
  return res.status(204).send();
};

export const HttpResponse = {
  ok: httpOk,
  created: httpCreated,
  noContent: httpNoContent,
};
