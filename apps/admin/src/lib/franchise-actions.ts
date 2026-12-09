"use server";
import { editorialDrafts } from "./editorial-drafts";

export async function lookupFranchiseSpinOff(id: string, lead: unknown) {
  return editorialDrafts.lookupFranchiseSpinOff(id, lead, crypto.randomUUID());
}

export async function franchiseAdaptation(id: string) {
  return editorialDrafts.franchiseAdaptation(id, crypto.randomUUID());
}

export async function searchFranchises(id: string, query: string) {
  return editorialDrafts.searchFranchises(id, query, crypto.randomUUID());
}
export async function franchiseMembers(id: string, group: string) {
  return editorialDrafts.franchiseMembers(id, group, crypto.randomUUID());
}
