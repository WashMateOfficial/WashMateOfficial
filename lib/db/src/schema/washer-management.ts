import { pgTable, serial, varchar, text, integer, timestamp } from "drizzle-orm/pg-core";

/** Order-specific communication and post-service feedback. Messages are immutable;
 * admins resolve a complaint by changing its status and recording a separate note. */
export const orderFeedback = pgTable("order_feedback", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull(),
  authorId: varchar("author_id").notNull(),
  authorRole: text("author_role", { enum: ["customer", "washer"] }).notNull(),
  kind: text("kind", { enum: ["progress_note", "feedback", "complaint"] }).notNull(),
  rating: integer("rating"),
  message: text("message").notNull(),
  status: text("status", { enum: ["open", "resolved"] }).notNull().default("open"),
  adminNote: text("admin_note"),
  resolvedBy: varchar("resolved_by"),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const washerAdminControls = pgTable("washer_admin_controls", {
  washerId: varchar("washer_id").primaryKey(),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  reason: text("reason"),
  updatedBy: varchar("updated_by").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
