/**
 * Schema-design problems: write DBML, see it as a diagram, and check it.
 * The checks are in erd/checks.ts; `npm test` makes sure each model answer passes
 * all of them and each starter doesn't.
 */
import { check, tables, type DesignCheck } from "../erd/checks";
import type { EcoRef } from "../ecosystem";

export interface DesignQuestion {
  kind: "design";
  id: string;
  title: string;
  level: "easy" | "medium" | "hard";
  stage: string;
  tags: string[];
  related?: EcoRef[];
  prompt: string;
  requirements: string[];
  /** DBML the editor starts with. */
  starter: string;
  checks: DesignCheck[];
  /** A model answer, in DBML. */
  solution: string;
  explanation: string;
}

const LINES = ["order_items", "order_lines", "order_products", "line_items"];
const LOANS = ["loans", "borrowings", "checkouts"];
const COPIES = ["copies", "book_copies", "items"];
const MEMBERS = ["members", "patrons", "users", "borrowers"];
const SHOWS = ["shows", "showings", "screenings", "showtimes"];


/** At least one enum is declared, and some column uses it. */
const usesEnum = (label: string): DesignCheck => ({
  label,
  hint: "Declare an enum (enum order_status { placed  paid … }) and use it as a column's type.",
  test: (m) => m.enums.length > 0 && m.tables.some((t) => t.fields.some((f) => m.enums.some((e) => e.name === f.type))),
});

/** Some table points at `names` and is unique on that pointer plus a date column: one row per thing per day. */
const uniquePerDay = (names: string[], label: string, hint: string): DesignCheck => ({
  label,
  hint,
  test: (m) => {
    const targets = new Set(tables(m, names).map((t) => t.id));
    return m.tables.some((t) => {
      const fk = m.refs.find((r) => r.from.table === t.id && targets.has(r.to.table));
      if (!fk) return false;
      const days = t.fields.filter((f) => /night|date|day/i.test(f.name)).map((f) => f.name);
      const keys = [t.fields.filter((f) => f.pk).map((f) => f.name), ...t.keys.filter((k) => k.pk || k.unique).map((k) => k.columns)];
      return keys.some((k) => fk.from.fields.every((c) => k.includes(c)) && days.some((d) => k.includes(d)) && k.length === fk.from.fields.length + 1);
    });
  },
});

export const DESIGN_QUESTIONS: DesignQuestion[] = [
  {
    kind: "design",
    id: "design-blog-tags",
    title: "Design: blog posts with tags",
    level: "easy",
    stage: "modelling",
    tags: ["many-to-many", "junction table"],
    prompt: "Design the tables for a blog. Authors write posts; a post can have many tags and a tag is used on many posts.",
    requirements: ["Users who write posts", "Posts, each written by one user", "Tags, shared between posts", "A post can't get the same tag twice"],
    starter: "// Write DBML: tables, columns and refs. The diagram updates as you type.\nTable users {\n  id int [pk]\n  name varchar [not null]\n}\n",
    checks: [
      check.table(["posts", "articles"], "There is a posts table"),
      check.table(["tags"], "There is a tags table"),
      check.ref(["posts", "articles"], ["users", "authors"], "Each post points at its author"),
      check.manyToMany(["posts", "articles"], ["tags"], "Posts and tags are many-to-many through a junction table, unique per pair"),
      check.everyTableHasPk(),
    ],
    solution: `Table users {
  id int [pk]
  name varchar [not null]
  email varchar [not null, unique]
}

Table posts {
  id int [pk]
  author_id int [not null, ref: > users.id]
  title varchar [not null]
  body text
  published_at timestamptz
}

Table tags {
  id int [pk]
  name varchar [not null, unique]
}

Table post_tags {
  post_id int [ref: > posts.id]
  tag_id int [ref: > tags.id]

  indexes {
    (post_id, tag_id) [pk]
  }
}
`,
    explanation:
      "One-to-many (a user writes many posts) is a foreign key on the many side: posts.author_id. Many-to-many (posts ↔ tags) can't be a column on either table, so it gets its own junction table, post_tags. Its composite primary key (post_id, tag_id) stops the same tag being added to a post twice, and is also the index for \"tags of this post\".",
  },
  {
    kind: "design",
    id: "design-order-history",
    title: "Design: orders that keep their prices",
    level: "medium",
    stage: "modelling",
    tags: ["order lines", "snapshots"],
    prompt:
      "Design an online shop's orders. Customers place orders with several products in different quantities. Product prices change over time, but an old order must still show what the customer actually paid.",
    requirements: [
      "Customers and products",
      "Orders, each placed by one customer",
      "Each order has several products, each with a quantity",
      "The price paid is kept on the order, not looked up from today's product price",
    ],
    starter: "Table customers {\n  id int [pk]\n  name varchar\n}\n\nTable products {\n  id int [pk]\n  name varchar\n  price numeric(10,2)\n}\n",
    checks: [
      check.table(["orders"], "There is an orders table"),
      check.ref(["orders"], ["customers"], "Each order points at its customer"),
      check.manyToMany(["orders"], ["products"], "Order lines link orders to products, one line per product"),
      check.column(LINES, /price|amount|cost/, "Each order line keeps the price paid", "Copy the price onto the order line (e.g. unit_price) when the order is placed."),
      check.column(LINES, /qty|quantity/, "Each order line has a quantity", "Add a quantity column to the order line."),
      check.everyTableHasPk(),
    ],
    solution: `Table customers {
  id int [pk]
  name varchar [not null]
  email varchar [not null, unique]
}

Table products {
  id int [pk]
  name varchar [not null]
  price numeric(10,2) [not null, note: 'Today\\'s price']
}

Table orders {
  id int [pk]
  customer_id int [not null, ref: > customers.id]
  placed_at timestamptz [not null]
  status varchar [not null]
}

Table order_items {
  order_id int [ref: > orders.id]
  product_id int [ref: > products.id]
  quantity int [not null]
  unit_price numeric(10,2) [not null, note: 'Price when ordered']

  indexes {
    (order_id, product_id) [pk]
  }
}
`,
    explanation:
      "order_items is the junction between orders and products, and it carries data about the pair: quantity and unit_price. Copying the price is deliberate denormalization: products.price is today's price, while order_items.unit_price is a historical fact that must not change when the product does. The shop dataset in the SQL editor is built this way.",
  },
  {
    kind: "design",
    id: "design-library",
    title: "Design: library loans",
    level: "medium",
    stage: "modelling",
    tags: ["entities", "history"],
    prompt:
      "A library has many copies of each book. Members borrow copies and return them later. Design the tables so you can answer: which copies are out right now, and what has a member borrowed before?",
    requirements: ["Books and their physical copies", "Members", "Loans: which member borrowed which copy, when, and when it came back", "Past loans are kept, not overwritten"],
    starter: "Table books {\n  id int [pk]\n  title varchar\n}\n",
    checks: [
      check.table(COPIES, "Copies are separate from books"),
      check.ref(COPIES, ["books"], "Each copy points at its book"),
      check.table(MEMBERS, "There is a members table"),
      check.ref(LOANS, COPIES, "A loan points at the copy borrowed"),
      check.ref(LOANS, MEMBERS, "A loan points at the member"),
      check.column(LOANS, /return/, "A loan records when the copy came back", "Add a nullable returned_at: NULL means the copy is still out."),
      check.everyTableHasPk(),
    ],
    solution: `Table authors {
  id int [pk]
  name varchar [not null]
}

Table books {
  id int [pk]
  title varchar [not null]
  author_id int [ref: > authors.id]
  isbn varchar [unique]
}

Table copies {
  id int [pk]
  book_id int [not null, ref: > books.id]
  shelf varchar
}

Table members {
  id int [pk]
  name varchar [not null]
  joined_on date [not null]
}

Table loans {
  id int [pk]
  copy_id int [not null, ref: > copies.id]
  member_id int [not null, ref: > members.id]
  borrowed_at timestamptz [not null]
  due_on date [not null]
  returned_at timestamptz [note: 'NULL while the copy is out']
}
`,
    explanation:
      "A book (the title) and a copy (the thing on the shelf) are different entities: one book, many copies. A loan is an event, so it gets a new row each time, which keeps the history. \"What's out now\" is WHERE returned_at IS NULL. A partial unique index on loans (copy_id) WHERE returned_at IS NULL would stop one copy being lent twice at once.",
  },
  {
    kind: "design",
    id: "design-follows",
    title: "Design: followers, like Twitter",
    level: "medium",
    stage: "modelling",
    tags: ["self-referencing", "many-to-many"],
    prompt: "Users post short messages and follow other users. Following isn't mutual: I can follow you without you following me. Design the tables.",
    requirements: ["Users", "Posts, each by one user", "Who follows whom, in one direction", "You can't follow the same person twice"],
    starter: "Table users {\n  id int [pk]\n  handle varchar [unique]\n}\n",
    checks: [
      check.ref(["posts", "tweets", "messages"], ["users"], "Each post points at its user"),
      check.manyToMany(["users"], ["users"], "A follows table links users to users, unique per pair"),
      check.everyTableHasPk(),
    ],
    solution: `Table users {
  id int [pk]
  handle varchar [not null, unique]
  created_at timestamptz [not null]
}

Table posts {
  id bigint [pk]
  user_id int [not null, ref: > users.id]
  body varchar(280) [not null]
  created_at timestamptz [not null]
}

Table follows {
  follower_id int [ref: > users.id]
  followee_id int [ref: > users.id]
  created_at timestamptz [not null]

  indexes {
    (follower_id, followee_id) [pk]
  }
}
`,
    explanation:
      "Following is a many-to-many from users to users, so the junction table has two foreign keys to the same table, named by role (follower_id, followee_id). The composite primary key prevents duplicates and answers \"who do I follow\". \"Who follows me\" needs a second index on (followee_id, follower_id). A CHECK (follower_id <> followee_id) stops people following themselves. Walking this graph is a recursive CTE.",
    related: [{ app: "dsa-atlas", pattern: "Graphs" }],
  },
  {
    kind: "design",
    id: "design-cinema",
    title: "Design: cinema seat booking",
    level: "hard",
    stage: "modelling",
    tags: ["constraints", "concurrency"],
    prompt:
      "Design a cinema's booking system. A cinema has screens; each screen has fixed seats. A movie is shown many times (a show). Customers book one or more seats for a show. Two customers must never get the same seat for the same show.",
    requirements: ["Movies, screens and their seats", "Shows: a movie on a screen at a time", "Bookings by customers, with one or more seats", "The database itself prevents double-booking a seat for a show"],
    starter: "Table movies {\n  id int [pk]\n  title varchar\n}\n\nTable screens {\n  id int [pk]\n  name varchar\n}\n",
    checks: [
      check.ref(["seats"], ["screens"], "Seats belong to a screen"),
      check.ref(SHOWS, ["movies"], "A show points at its movie"),
      check.ref(SHOWS, ["screens"], "A show points at its screen"),
      check.uniqueAcross(
        [SHOWS, ["seats"]],
        "A seat can be booked only once per show (unique show + seat)",
        "Keep booked seats in a table with show_id and seat_id, and make (show_id, seat_id) its primary key or unique.",
      ),
      check.everyTableHasPk(),
    ],
    solution: `Table movies {
  id int [pk]
  title varchar [not null]
  minutes int [not null]
}

Table screens {
  id int [pk]
  name varchar [not null]
}

Table seats {
  id int [pk]
  screen_id int [not null, ref: > screens.id]
  row_label varchar(2) [not null]
  number int [not null]

  indexes {
    (screen_id, row_label, number) [unique]
  }
}

Table shows {
  id int [pk]
  movie_id int [not null, ref: > movies.id]
  screen_id int [not null, ref: > screens.id]
  starts_at timestamptz [not null]
}

Table customers {
  id int [pk]
  email varchar [not null, unique]
}

Table bookings {
  id int [pk]
  customer_id int [not null, ref: > customers.id]
  show_id int [not null, ref: > shows.id]
  created_at timestamptz [not null]
}

Table booked_seats {
  show_id int [ref: > shows.id]
  seat_id int [ref: > seats.id]
  booking_id int [not null, ref: > bookings.id]

  indexes {
    (show_id, seat_id) [pk]
  }
}
`,
    explanation:
      "Double-booking is prevented by a constraint, not by application code. booked_seats has a primary key on (show_id, seat_id), so when two people race for the same seat the second INSERT fails with a unique violation, even under concurrency. show_id is copied onto booked_seats (it's also on bookings) precisely so the constraint can include it. A trigger or composite foreign key should also make sure the seat is on the show's screen.",
    related: [{ app: "structura", topic: "locking" }],
  },
  {
    kind: "design",
    id: "design-food-delivery",
    title: "Design: a food-delivery app",
    level: "medium",
    stage: "modelling",
    tags: ["DBML", "enum", "order lines"],
    related: [{ app: "structura", topic: "dbml" }, { app: "structura", topic: "food-delivery" }],
    prompt:
      "Design the tables for a food-delivery app. Restaurants have menu items. A customer orders from one restaurant at a time, picking several items in different quantities. A delivery partner is assigned after the order is placed. An order moves through a fixed set of statuses, and menu prices change over time.",
    requirements: [
      "Restaurants and their menu items",
      "Customers and their orders, each from one restaurant",
      "Order lines: which items, how many, at what price paid",
      "A delivery partner, assigned later (so it can be empty at first)",
      "Order status from a fixed list, as a DBML enum",
    ],
    starter: "// Use DBML: Table, [pk], [ref: > table.id], enum. The diagram updates as you type.\nTable restaurants {\n  id int [pk]\n  name varchar [not null]\n}\n",
    checks: [
      check.ref(["menu_items", "dishes", "items"], ["restaurants"], "Menu items belong to a restaurant"),
      check.ref(["orders"], ["customers", "users"], "An order points at its customer"),
      check.ref(["orders"], ["restaurants"], "An order points at its restaurant"),
      check.ref(LINES, ["orders"], "Order lines point at their order"),
      check.ref(LINES, ["menu_items", "dishes", "items"], "Order lines point at the menu item"),
      check.ref(["orders"], ["delivery_partners", "riders", "drivers", "couriers"], "An order points at its delivery partner"),
      check.column(LINES, /price|paise|amount/, "Order lines keep the price paid", "Copy the item's price onto the order line (price_paise), so a later price change doesn't rewrite old orders."),
      usesEnum("Order status is an enum"),
      check.everyTableHasPk(),
    ],
    solution: `enum order_status {
  placed
  accepted
  preparing
  picked_up
  delivered
  cancelled
}

Table restaurants {
  id int [pk]
  name varchar [not null]
  city varchar [not null]
}

Table menu_items {
  id int [pk]
  restaurant_id int [not null, ref: > restaurants.id]
  name varchar [not null]
  price_paise int [not null, note: 'the current price']
  available boolean [not null, default: true]
}

Table customers {
  id int [pk]
  phone varchar(15) [not null, unique]
  name varchar
}

Table delivery_partners {
  id int [pk]
  name varchar [not null]
  phone varchar(15) [not null, unique]
}

Table orders {
  id bigint [pk]
  customer_id int [not null, ref: > customers.id]
  restaurant_id int [not null, ref: > restaurants.id]
  delivery_partner_id int [ref: > delivery_partners.id, note: 'empty until assigned']
  status order_status [not null, default: 'placed']
  total_paise int [not null]
  placed_at timestamptz [not null, default: \`now()\`]

  indexes {
    (customer_id, placed_at)
    (restaurant_id, status)
  }
}

Table order_items {
  order_id bigint [not null]
  menu_item_id int [not null, ref: > menu_items.id]
  quantity int [not null, check: \`quantity > 0\`]
  price_paise int [not null, note: 'the price paid, copied when ordered']

  indexes {
    (order_id, menu_item_id) [pk]
  }
}

Ref: order_items.order_id > orders.id [delete: cascade]
`,
    explanation:
      "Every \"belongs to\" is a foreign key on the many side: menu_items.restaurant_id, orders.customer_id, orders.restaurant_id. delivery_partner_id has no [not null], because the order exists before a partner is assigned. order_items is the many-to-many between orders and menu items, with its own facts (quantity, price_paise) and a composite primary key so one item appears once per order. price_paise is copied onto the line, so changing a menu price never changes an old bill. The status is a DBML enum, which becomes CREATE TYPE … AS ENUM in PostgreSQL. The delete: cascade setting is on a Ref: line, because inline refs can't carry settings.",
  },
  {
    kind: "design",
    id: "design-hotel-booking",
    title: "Design: hotel rooms that can't be double-booked",
    level: "hard",
    stage: "modelling",
    tags: ["DBML", "constraints", "concurrency"],
    related: [{ app: "structura", topic: "dbml" }, { app: "structura", topic: "locking" }],
    prompt:
      "Design a hotel booking system. A hotel has rooms of different types (a deluxe room costs more than a standard one). A guest books one or more rooms for a range of nights. The same room must never be booked by two bookings for the same night, and the database itself must refuse it.",
    requirements: [
      "Hotels, room types and rooms",
      "Guests and their bookings, with check-in and check-out dates",
      "Which rooms each booking holds, night by night",
      "The database refuses a second booking of a room for a night it is already taken",
    ],
    starter: "Table hotels {\n  id int [pk]\n  name varchar [not null]\n}\n\nTable rooms {\n  id int [pk]\n  number varchar\n}\n",
    checks: [
      check.ref(["rooms"], ["hotels"], "Rooms belong to a hotel"),
      check.ref(["rooms"], ["room_types", "categories"], "Each room has a room type"),
      check.ref(["bookings", "reservations"], ["guests", "customers", "users"], "A booking points at its guest"),
      uniquePerDay(
        ["rooms"],
        "A room can be held only once per night (unique room + night)",
        "Keep one row per room per night (room_id, night) and make that pair the primary key or unique: the second insert for the same night fails.",
      ),
      check.everyTableHasPk(),
    ],
    solution: `Table hotels {
  id int [pk]
  name varchar [not null]
  city varchar [not null]
}

Table room_types {
  id int [pk]
  hotel_id int [not null, ref: > hotels.id]
  name varchar [not null, note: 'standard, deluxe, suite']
  price_paise int [not null, note: 'per night']
}

Table rooms {
  id int [pk]
  hotel_id int [not null, ref: > hotels.id]
  room_type_id int [not null, ref: > room_types.id]
  number varchar(10) [not null]

  indexes {
    (hotel_id, number) [unique]
  }
}

Table guests {
  id int [pk]
  email varchar [not null, unique]
  name varchar [not null]
}

Table bookings {
  id bigint [pk]
  guest_id int [not null, ref: > guests.id]
  check_in date [not null]
  check_out date [not null, note: 'the morning they leave; not a night stayed']
  created_at timestamptz [not null, default: \`now()\`]
}

Table room_nights {
  room_id int [not null, ref: > rooms.id]
  night date [not null]
  booking_id bigint [not null, ref: > bookings.id]

  indexes {
    (room_id, night) [pk]
    booking_id
  }
}
`,
    explanation:
      "Overlapping date ranges are hard to stop with a plain unique key, so the booking is also stored night by night: a 3-night stay in room 204 is 3 rows in room_nights. The primary key (room_id, night) makes the database refuse a second booking of room 204 for the same night, even when two requests arrive at the same moment: one insert wins and the other gets a unique violation, so the app rolls that booking back. check_out is the leaving day, so a 12 to 15 March stay holds the nights of the 12th, 13th and 14th, and the next guest can check in on the 15th. (In PostgreSQL alone, an exclusion constraint on a date range does the same without the extra rows.) Price lives on room_types, because every deluxe room in a hotel costs the same.",
  },
  {
    kind: "design",
    id: "design-team-chat",
    title: "Design: team chat with channels and threads",
    level: "medium",
    stage: "modelling",
    tags: ["DBML", "many-to-many", "self-referencing"],
    related: [{ app: "structura", topic: "dbml" }, { app: "structura", topic: "chat-system" }],
    prompt:
      "Design the tables for a team chat app like Slack. People join workspaces. A workspace has channels, and only members of a channel can post in it. A message can start a thread, and replies point at the message they answer.",
    requirements: [
      "Users and workspaces; a user can be in many workspaces",
      "Channels inside a workspace",
      "Channel members; nobody is a member of the same channel twice",
      "Messages in a channel, written by a user",
      "Thread replies that point at the message they answer",
    ],
    starter: "Table users {\n  id int [pk]\n  email varchar [unique]\n}\n\nTable workspaces {\n  id int [pk]\n  name varchar\n}\n",
    checks: [
      check.manyToMany(["users"], ["workspaces", "teams"], "Users and workspaces are many-to-many, unique per pair"),
      check.ref(["channels"], ["workspaces", "teams"], "Channels belong to a workspace"),
      check.manyToMany(["users"], ["channels"], "Channel members link users and channels, unique per pair"),
      check.ref(["messages", "posts"], ["channels"], "A message is in a channel"),
      check.ref(["messages", "posts"], ["users"], "A message has an author"),
      check.ref(["messages", "posts"], ["messages", "posts"], "A reply points at the message it answers (a self-reference)"),
      check.everyTableHasPk(),
    ],
    solution: `Table users {
  id int [pk]
  email varchar [not null, unique]
  name varchar [not null]
}

Table workspaces {
  id int [pk]
  name varchar [not null]
}

Table workspace_members {
  workspace_id int [ref: > workspaces.id]
  user_id int [ref: > users.id]
  role varchar(10) [not null, default: 'member']
  joined_at timestamptz [not null]

  indexes {
    (workspace_id, user_id) [pk]
  }
}

Table channels {
  id int [pk]
  workspace_id int [not null, ref: > workspaces.id]
  name varchar(80) [not null]

  indexes {
    (workspace_id, name) [unique]
  }
}

Table channel_members {
  channel_id int [ref: > channels.id]
  user_id int [ref: > users.id]
  last_read_message_id bigint

  indexes {
    (channel_id, user_id) [pk]
    user_id
  }
}

Table messages {
  id bigint [pk]
  channel_id int [not null, ref: > channels.id]
  user_id int [not null, ref: > users.id]
  parent_id bigint [ref: > messages.id, note: 'empty for a top-level message']
  body text [not null]
  created_at timestamptz [not null]

  indexes {
    (channel_id, created_at)
    parent_id
  }
}
`,
    explanation:
      "Two many-to-many relationships, each with its own junction table: workspace_members (with a role) and channel_members (with how far the user has read, for the unread count). Each has a composite primary key so nobody joins twice. Channel names are unique only inside a workspace, hence (workspace_id, name) [unique]. A thread is a self-reference: messages.parent_id points at another message and is empty for top-level ones. The index on (channel_id, created_at) loads a channel's latest messages, and the one on parent_id loads a thread's replies. \"Only members can post\" is checked by the app (or a policy), because a foreign key can't say \"this user is in that channel\".",
  },
];
