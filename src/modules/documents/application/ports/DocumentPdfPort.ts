import type { DocumentDTO } from '../../domain/entities/Document.js';

export interface DocumentPdfPort {
  renderPdf(document: DocumentDTO): Buffer;
  renderHtml(document: DocumentDTO): string;
}
