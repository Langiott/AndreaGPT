import { Router } from "express";
import sharp from "sharp";
import { z } from "zod";
import { collectionInput, collectionItemInput, collectionPhotoLimit, photoInput, photoChanges, photoDataChanges, type createCollectionStore } from "./office_collections";
import { OfficeError } from "./office_error";

const itemInput = collectionItemInput.extend({ collectionId: z.uuid() });
const itemUpdateInput = itemInput.extend({ newCollection: collectionInput.shape.title.optional() });
const uploadInput = photoInput.extend({ data: z.base64().max(4 * Math.ceil(collectionPhotoLimit / 3)) });

export function collectionRoutes(store: ReturnType<typeof createCollectionStore>, loadPhoto: (id: number, limit: number) => Promise<{ key: string; name: string; bytes: Buffer; preview: boolean }>) {
  const router = Router();
  router.get("/", (_request, response) => response.json(store.archive()));
  router.get("/destinations", (_request, response) => response.json(store.listCollections()));
  router.post("/", (request, response) => response.status(201).json(store.saveCollection(collectionInput.parse(request.body))));
  router.put("/:id", (request, response) => response.json(store.saveCollection(collectionInput.parse(request.body), request.params.id)));
  router.delete("/:id", (request, response) => {
    if (!store.deleteCollection(request.params.id)) throw new OfficeError("Collezione non trovata.");
    response.sendStatus(204);
  });
  router.post("/:id/indexed-photos", async (request, response) => {
    const { photoId } = z.object({ photoId: z.number().int().positive() }).parse(request.body);
    if (!store.collectionById(request.params.id)) throw new OfficeError("Collezione non trovata.");
    const source = await loadPhoto(photoId, collectionPhotoLimit).catch(() => {
      throw new OfficeError(`La foto ${photoId} non è più disponibile nell’indice.`);
    });
    const result = store.associateIndexedPhoto(request.params.id, source);
    response.json({ ...result, preview: result.added && source.preview });
  });
  router.post("/items/new", (request, response) => {
    const { collectionId, ...item } = itemInput.parse(request.body);
    response.status(201).json(store.saveItem(collectionId, item));
  });
  router.put("/items/:id", (request, response) => {
    const { collectionId, newCollection, ...item } = itemUpdateInput.parse(request.body);
    response.json(newCollection
      ? store.moveItemToNewCollection(request.params.id, newCollection, item)
      : store.saveItem(collectionId, item, request.params.id));
  });
  router.put("/photos/:id/item", (request, response) => {
    const { collectionId, ...item } = itemInput.parse(request.body);
    response.json(store.savePhotoItem(request.params.id, collectionId, item));
  });
  router.delete("/items/:id", (request, response) => {
    if (!store.deleteItem(request.params.id)) throw new OfficeError("Elemento non trovato.");
    response.sendStatus(204);
  });
  router.post("/items/:id/photos", (request, response) => {
    const { data, ...photo } = uploadInput.parse(request.body);
    response.status(201).json(store.addPhoto(request.params.id, photo, Buffer.from(data, "base64")));
  });
  router.get("/photos/:id", async (request, response) => {
    const photo = store.photoData(request.params.id);
    if (!photo) { response.sendStatus(404); return; }
    response.set("X-Content-Type-Options", "nosniff");
    if (request.query.thumb === "1") {
      const thumbnail = await sharp(Buffer.from(photo.bytes)).rotate().resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
      response.set("Cache-Control", "private, max-age=604800").type("image/jpeg").send(thumbnail);
      return;
    }
    response.set("Cache-Control", "private, max-age=3600").type(photo.mime).send(Buffer.from(photo.bytes));
  });
  router.patch("/photos/:id", (request, response) => response.json(store.updatePhoto(request.params.id, photoChanges.parse(request.body))));
  router.put("/photos/:id", (request, response) => response.json(store.replacePhotoData(request.params.id, photoDataChanges.parse(request.body).data)));
  router.delete("/photos/:id", (request, response) => {
    if (!store.deletePhoto(request.params.id)) throw new OfficeError("Foto non trovata.");
    response.sendStatus(204);
  });
  return router;
}
