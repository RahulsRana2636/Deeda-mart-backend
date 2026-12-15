import type { NextFunction, Response } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { MediaUseCases } from '../../../application/use-cases/MediaUseCases.js';

export interface MediaController {
  uploadMedia(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  createSignature(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  registerMedia(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  listAdminAssets(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateMetadata(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  deleteAsset(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createMediaController = (mediaUseCases: MediaUseCases): MediaController => ({
  uploadMedia: async (req, res, next) => {
    try {
      const result = await mediaUseCases.uploadMediaAsset({
        imageDataUri: req.body?.imageDataUri,
        imageUrl: req.body?.imageUrl,
        fileName: req.body?.fileName,
        mimeType: req.body?.mimeType,
        folder: req.body?.folder,
        publicIdPrefix: req.body?.publicIdPrefix,
        altText: req.body?.altText,
        entityType: req.body?.entityType,
        entityId: req.body?.entityId,
        slot: req.body?.slot,
        uploadedBy: req.user?.id || null,
        metadata: req.body?.metadata,
      });

      res.status(201).json({
        success: true,
        message: 'Media uploaded and metadata saved.',
        data: result.asset,
        deliveryUrls: result.deliveryUrls,
      });
    } catch (err) {
      next(err);
    }
  },

  createSignature: async (req, res, next) => {
    try {
      const signature = mediaUseCases.createUploadSignature({
        folder: req.body?.folder,
        publicIdPrefix: req.body?.publicIdPrefix,
      });
      res.status(200).json({ success: true, data: signature });
    } catch (err) {
      next(err);
    }
  },

  registerMedia: async (req, res, next) => {
    try {
      const result = await mediaUseCases.registerMediaAsset({
        secureUrl: req.body?.secureUrl,
        publicId: req.body?.publicId,
        assetId: req.body?.assetId,
        provider: req.body?.provider,
        folder: req.body?.folder,
        format: req.body?.format,
        width: req.body?.width,
        height: req.body?.height,
        bytes: req.body?.bytes,
        altText: req.body?.altText,
        entityType: req.body?.entityType,
        entityId: req.body?.entityId,
        slot: req.body?.slot,
        uploadedBy: req.user?.id || null,
        metadata: req.body?.metadata,
      });

      res.status(201).json({
        success: true,
        data: result.asset,
        deliveryUrls: result.deliveryUrls,
      });
    } catch (err) {
      next(err);
    }
  },

  listAdminAssets: async (req, res, next) => {
    try {
      const result = await mediaUseCases.listMediaAssets({
        folder: req.query.folder ? String(req.query.folder) : undefined,
        entityType: req.query.entityType ? String(req.query.entityType) : undefined,
        provider: req.query.provider ? String(req.query.provider) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 24,
      });
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  },

  updateMetadata: async (req, res, next) => {
    try {
      const asset = await mediaUseCases.updateMediaAsset(
        String(req.params.id),
        {
          altText: req.body?.altText,
          entityType: req.body?.entityType,
          entityId: req.body?.entityId,
          slot: req.body?.slot,
        },
        { id: req.user?.id, role: req.user?.role },
      );
      res.status(200).json({ success: true, data: asset });
    } catch (err) {
      next(err);
    }
  },

  deleteAsset: async (req, res, next) => {
    try {
      const result = await mediaUseCases.deleteMediaAsset(String(req.params.id), {
        id: req.user?.id,
        role: req.user?.role,
      });
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  },
});
