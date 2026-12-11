import { Router } from "express";
import { getTags, deleteTag } from "../controllers/tag.controller.js";
import { requireAuth } from "../middleware/auth.middleware.js";
import { rejectMalformedIds } from "../middleware/uuidParams.middleware.js";

const router = Router();
rejectMalformedIds(router);

router.get("/tags", requireAuth, getTags);
router.delete("/tags/:id", requireAuth, deleteTag);

export default router;
