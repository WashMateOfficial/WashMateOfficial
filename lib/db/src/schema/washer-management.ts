import { pgTable, serial, varchar, text, integer, timestamp } from "drizzle-orm/pg-core";
import { orders } from "./schema";
import { users } from "./models/auth";

/** Order-specific communication and post-service feedback. Messages are immutable;
 * admins resolve a complaint by changing its status and recording a separate note. */
export const orderFeedback = pgTable("order_feedback", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  authorId: varchar("author_id").notNull().references(() => users.id),
  authorRole: text("author_role", { enum: ["customer", "washer"] }).notNull(),
  kind: text("kind", { enum: ["progress_note", "feedback", "complaint"] }).notNull(),
  rating: integer("rating"),
  message: text("message").notNull(),
  status: text("status", { enum: ["open", "resolved"] }).notNull().default("open"),
  adminNote: text("admin_note"),
  resolvedBy: varchar("resolved_by").references(() => users.id),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const washerAdminControls = pgTable("washer_admin_controls", {
  washerId: varchar("washer_id").primaryKey().references(() => users.id),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  reason: text("reason"),
  updatedBy: varchar("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
