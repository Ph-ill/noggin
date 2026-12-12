import { z } from "zod";
import { kinds } from "./parse.js";
import { locationOf, palette } from "../shared/inbox.js";

const fields = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[^\p{Cc}›>]+$/u),
    description: z.string().trim().max(160),
    emoji: z
      .string()
      .trim()
      .regex(/^\p{RGI_Emoji}$/v),
    color: z.string().regex(/^#[a-f\d]{6}$/i),
    archived: z.boolean(),
    position: z.number().int().nonnegative(),
  })
  .partial()
  .strict();
const create = fields.extend({
  name: fields.shape.name.unwrap(),
  kind: z.enum(kinds).optional(),
  parentId: z.string().min(1).optional(),
});

export function findCategory(tree, key) {
  for (const parent of tree) {
    if (parent.id === key) return parent;
    const child = parent.subcategories.find((c) => c.id === key);
    if (child) return child;
  }
}

export function validLocation(tree, x, visible = false) {
  const { parent, child } = locationOf(tree, x);
  return (
    parent &&
    parent.kind === x.kind &&
    (!x.subcategoryId || child) &&
    !(visible && (parent.archived || child?.archived))
  );
}

// All writes share the item transaction, including revision checks on undo.
export function categoryActions({
  categories,
  change,
  uid,
  ensure,
  found,
  check,
}) {
  function save(input, key) {
    const adding = key === undefined;
    const parsed = (adding ? create : fields).safeParse(input);
    if (!parsed.success) {
      const field = parsed.error.issues[0].path[0];
      const hints = {
        emoji: "Choose one emoji for this category.",
        name: "Choose a name of 1–40 characters without › or >.",
        description: "Keep your examples under 161 characters.",
        color: "Choose a colour from the palette or use #RRGGBB.",
      };
      ensure(
        false,
        hints[field] || "Check the category details and try again.",
      );
    }
    const { parentId, kind, position, ...data } = parsed.data;
    let category;
    const { undo } = change((map, tree) => {
      const current = adding ? null : found(findCategory(tree, key));
      const parentKey = parentId ?? current?.parentId;
      const parent = parentKey ? found(findCategory(tree, parentKey)) : null;
      ensure(
        !parent?.parentId,
        "Subcategories can’t have their own subcategories.",
      );
      ensure(
        !parent || !kind || kind === parent.kind,
        "Use the parent’s type.",
      );
      const siblings = parent ? parent.subcategories : tree;
      const limit = parent ? 12 : 40;
      ensure(
        !adding || siblings.length < limit,
        "There’s room for up to " +
          limit +
          (parent ? " subcategories here." : " categories."),
      );
      category = current || {
        id: uid(),
        kind: parent?.kind ?? kind ?? "note",
        emoji: "📁",
        color: parent?.color ?? palette[0],
        description: "",
        archived: false,
        builtIn: false,
        ...(parent ? { parentId } : { subcategories: [] }),
      };
      Object.assign(category, data);
      check(category.name);
      check(category.description);
      check(category.name + " " + category.description);
      ensure(
        !siblings.some(
          (c) =>
            c !== category &&
            c.name.toLowerCase() === category.name.toLowerCase(),
        ),
        "That name is already here. Try another one.",
      );
      if (adding) siblings.push(category);
      if (position !== undefined) {
        ensure(position < siblings.length, "Choose a spot in this list.");
        siblings.splice(siblings.indexOf(category), 1);
        siblings.splice(position, 0, category);
      }
    });
    return { category, undo };
  }
  return {
    categories,
    category: (key) => found(findCategory(categories(), key)),
    createCategory: (input) => save(input),
    updateCategory: (key, input) => save(input, z.string().parse(key)),
    deleteCategory(key) {
      return change((map, tree) => {
        const c = found(findCategory(tree, key));
        ensure(!c.builtIn, "You can hide a built-in category instead.");
        const siblings = c.parentId
          ? findCategory(tree, c.parentId).subcategories
          : tree;
        siblings.splice(siblings.indexOf(c), 1);
        for (const x of map.values()) {
          if (x.categoryId === key || x.subcategoryId === key) {
            x.categoryId = c.parentId ?? x.kind;
            delete x.subcategoryId;
          }
        }
      });
    },
  };
}
