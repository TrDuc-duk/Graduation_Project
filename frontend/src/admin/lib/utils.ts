import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/** Ghép class Tailwind (prefix `tw:`), lớp sau thắng lớp trước khi trùng thuộc tính. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
