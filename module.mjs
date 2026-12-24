// @ts-check
import { appRoot } from "@prisma/composer";
import aboudBroasterCartService from "./artifacts/aboud-broaster-cart/service.mjs";
import apiServerService from "./artifacts/api-server/service.mjs";

export default appRoot("aboud-broaster", ({ provision }) => {
  provision(aboudBroasterCartService, { id: "aboudbroastercart" });
  provision(apiServerService, { id: "apiserver" });
});
