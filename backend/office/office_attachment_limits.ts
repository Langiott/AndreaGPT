export const officeAttachmentLimitMb = 128;
export const officeAttachmentLimit = officeAttachmentLimitMb * 1024 * 1024;
export const officeAttachmentCount = 8;
export const officeAttachmentBase64Limit = 4 * Math.ceil(officeAttachmentLimit / 3);
// Include each file's Base64 padding and the JSON envelope for names and message text.
export const officeRequestBodyLimit = officeAttachmentBase64Limit + 4 * officeAttachmentCount + 32 * 1024;

export type OfficeAttachment = { id: string; name: string; size: number; image: boolean };
