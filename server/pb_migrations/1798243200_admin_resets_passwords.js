/// <reference path="../pb_data/types.d.ts" />
//
// Lets an active Admin set a new password for a team member who forgot theirs.
// There is no email reset, because people log in with a phone number. Everyone else
// still has to give their current password to change it.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.manageRule = '@request.auth.active = true && @request.auth.role = "admin"';
  app.save(users);
}, (app) => {
  const users = app.findCollectionByNameOrId("users");
  users.manageRule = null;
  app.save(users);
});
