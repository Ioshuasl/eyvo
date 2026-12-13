const contexts =
  "user auth glucose insulin therapy nutrition clinical_engine simulator guardian caregiver report community education sync notification audit".split(
    " ",
  );
const rule = (name, from, to) => ({
  name,
  severity: "error",
  from: { path: from },
  to,
});
const tech = "(^|/)(express|@prisma|pg|bullmq|redis|ioredis)/|^generated/";
const pure = "^src/packages/[^/]+/(services|models|policies|ports)/";
module.exports = {
  forbidden: [
    rule("cycles", "^src/", { circular: true }),
    rule("unresolved", "^src/", { couldNotResolve: true }),
    rule("shared", "^src/shared/", { path: "^src/(?!shared/)|" + tech }),
    rule("infra", "^src/infra/", { path: "^src/(?!infra/|shared/)" }),
    rule("composition", "^src/packages/", {
      path: "^src/(bootstrap/|app\\.|server\\.|worker\\.)",
    }),
    rule("ports", pure, {
      path:
        "^src/infra/|^src/packages/[^/]+/(adapters|repositories|controllers|endpoints)/|_module\\.ts$|" +
        tech,
    }),
    rule("user-independent-of-auth", "^src/packages/user/", {
      path: "^src/packages/auth/",
    }),
    ...contexts.map((c) =>
      rule("private-" + c, "^src/(?!bootstrap/|packages/" + c + "/)", {
        path: "^src/packages/" + c + "/(?!" + c + "_public\\.ts$)",
      }),
    ),
  ],
  options: {
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
    doNotFollow: { path: "node_modules|^generated/" },
  },
};
