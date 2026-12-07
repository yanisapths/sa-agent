import type { NextFunction, Request, Response } from "express";
import { finderPickerAvailable, pickFolderInFinder } from "../../internal/workspace/pick";

/** `finder` false means the frontend opens the browser's own folder picker instead. */
export const pickerHandler = (_req: Request, res: Response) => {
  return res.json({ ok: true, data: { finder: finderPickerAvailable() } });
};

export const pickFolderHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const path = await pickFolderInFinder();
    return res.json({ ok: true, data: { path } });
  } catch (err) {
    next(err);
  }
};
