const mongoose = require("mongoose");
const Pizza = require("../models/Pizza");
const AppError = require("../utils/AppError");
const blobClient = require("@vercel/blob/client");
const blobSdk = require("@vercel/blob");
const { protect, restrictTo } = require("../middleware/authMiddleware");
const pizzaBlobService = require("../services/pizzaBlobService");

const PIZZA_IMAGE_UPLOAD_PREFIX = "pizza-images/";
const PIZZA_IMAGE_CALLBACK_PATH = "/api/pizzas/images/upload";
const PIZZA_IMAGE_PATH = /^pizza-images\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpe?g|png|webp)$/i;

function validateUploadPath(pathname) {
  const contentType = pizzaBlobService.contentTypeForPizzaImagePath(pathname);
  if (typeof pathname !== "string" || !pathname.startsWith(PIZZA_IMAGE_UPLOAD_PREFIX) || !PIZZA_IMAGE_PATH.test(pathname) || !contentType) {
    throw new AppError("Choose a JPEG, PNG, or WebP image with a valid randomized pizza image filename.", 400);
  }
  return contentType;
}

function getPizzaUploadTokenOptions(pathname) {
  return {
    pathname,
    operations: ["put"],
    allowedContentTypes: [validateUploadPath(pathname)],
    maximumSizeInBytes: pizzaBlobService.MAX_PIZZA_IMAGE_BYTES,
  };
}

function getPizzaImageCallbackUrl({ isLocalStartup = false } = {}) {
  const configuredOrigin = process.env.VERCEL_BLOB_CALLBACK_URL?.trim();
  if (configuredOrigin) {
    if (!isLocalStartup) {
      throw new AppError("VERCEL_BLOB_CALLBACK_URL is supported for local development only.", 503);
    }
    let parsed;
    try {
      parsed = new URL(configuredOrigin);
    } catch {
      throw new AppError("Pizza image callback URL is not configured correctly.", 503);
    }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== "/" && parsed.pathname !== "")) {
      throw new AppError("Pizza image callback URL must be an HTTPS tunnel origin.", 503);
    }
    return `${parsed.origin}${PIZZA_IMAGE_CALLBACK_PATH}`;
  }

  if (isLocalStartup) {
    throw new AppError("Pizza image uploads require VERCEL_BLOB_CALLBACK_URL to reach this local server.", 503);
  }

  const host = process.env.VERCEL_ENV === "preview"
    ? process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL
    : process.env.VERCEL_ENV === "production"
      ? process.env.VERCEL_PROJECT_PRODUCTION_URL
      : null;
  if (!host || !/^[a-z0-9.-]+$/i.test(host)) {
    throw new AppError("Pizza image callback URL is not available for this deployment.", 503);
  }
  return `https://${host}${PIZZA_IMAGE_CALLBACK_PATH}`;
}

function safePizzaUploadErrorDetails(error) {
  const sensitiveEnvironmentKeys = [
    "VERCEL_OIDC_TOKEN",
    "BLOB_READ_WRITE_TOKEN",
    "BLOB_STORE_ID",
    "BLOB_WEBHOOK_PUBLIC_KEY",
    "VERCEL_BLOB_CALLBACK_URL",
  ];
  let message = typeof error?.message === "string" ? error.message : "Unknown upload error";
  for (const key of sensitiveEnvironmentKeys) {
    const value = process.env[key];
    if (typeof value === "string" && value.length >= 4) {
      message = message.split(value).join("[redacted]");
    }
  }
  message = message
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[redacted-url]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/vercel_blob_[A-Za-z0-9._-]+/gi, "[redacted-token]")
    .replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[redacted-token]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 400);

  const name = typeof error?.name === "string" && /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(error.name)
    ? error.name
    : "Error";
  const code = typeof error?.code === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(error.code)
    ? error.code
    : undefined;
  const status = Number.isInteger(error?.statusCode)
    ? error.statusCode
    : Number.isInteger(error?.status)
      ? error.status
      : undefined;

  return { name, message, ...(code ? { code } : {}), ...(status ? { status } : {}) };
}

async function validatePizzaBlobUrl(imageUrl) {
  if (!pizzaBlobService.isPizzaBlobUrlCandidate(imageUrl)) return;
  try {
    await pizzaBlobService.inspectPizzaBlob(imageUrl);
  } catch {
    throw new AppError("Uploaded pizza image is invalid or unavailable. Choose the image again and retry.", 400);
  }
}

function authorizePizzaImageUpload(req, res, next) {
  // Signed Vercel completion callbacks have no user session; handleUploadPresigned
  // verifies their signature before invoking the completion handler.
  if (req.body?.type === "blob.upload-completed") return next();
  return protect(req, res, (authError) => {
    if (authError) return next(authError);
    return restrictTo("admin", "demoAdmin")(req, res, next);
  });
}

async function uploadPizzaImage(req, res) {
  let operation = "handle-upload-presigned";
  try {
    const result = await blobClient.handleUploadPresigned({
      body: req.body,
      request: req,
      getSignedToken: async (pathname) => {
        operation = "validate-upload-path";
        const options = getPizzaUploadTokenOptions(pathname);
        operation = "issue-signed-token";
        const token = await blobSdk.issueSignedToken(options);
        operation = "resolve-callback-url";
        const callbackUrl = getPizzaImageCallbackUrl({
          isLocalStartup: req.app?.locals?.isLocalStartup === true,
        });
        operation = "handle-upload-presigned";
        return {
          token,
          urlOptions: { callbackUrl },
        };
      },
      onUploadCompleted: async ({ blob }) => {
        operation = "inspect-upload-completion";
        try {
          await pizzaBlobService.inspectPizzaBlob(blob.url);
        } catch (error) {
          if (error instanceof pizzaBlobService.InvalidPizzaImageError) {
            operation = "cleanup-invalid-upload";
            await pizzaBlobService.deletePizzaBlobIfUnreferenced(blob.url, Pizza);
          }
        }
      },
    });
    // The client SDK expects its presigned URL payload at the JSON response root.
    return res.status(200).json(result);
  } catch (error) {
    if (!(error instanceof AppError)) {
      console.error("Pizza image upload diagnostic", {
        operation,
        ...safePizzaUploadErrorDetails(error),
      });
    }
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({ success: false, status: "error", message: error.message });
    }
    const statusCode = error?.statusCode === 400 || req.body?.type === "blob.upload-completed" ? 400 : 500;
    return res.status(statusCode).json({
      success: false,
      status: "error",
      message: statusCode === 400 ? "Invalid pizza image upload request." : "Pizza image upload failed. Please try again.",
    });
  }
}

// Create a new pizza
async function createPizza(req, res, next) {
  try {
    await validatePizzaBlobUrl(req.body.image);
    const newPizza = await Pizza.create(req.body);

    res.status(201).json({
      success: true,
      message: "Pizza created successfully",
      data: newPizza,
    });
  } catch (error) {
    next(error);
  }
}

// Get all pizzas

async function getAllPizzas(req, res, next) {
  try {
    const filter = {};

    // 1. Filter by availability
    if (req.query.isAvailable !== undefined) {
      if (
        !["true", "false"].includes(req.query.isAvailable)
      ) {
        return next(
          new AppError(
            "isAvailable must be true or false",
            400,
          ),
        );
      }

      filter.isAvailable = req.query.isAvailable === "true";
    }

    // 2. Validate price filters
    const { minPrice, maxPrice } = req.query;

    if (
      minPrice !== undefined &&
      (minPrice.trim() === "" ||
        !Number.isFinite(Number(minPrice)) ||
        Number(minPrice) < 0)
    ) {
      return next(
        new AppError(
          "minPrice must be a valid non-negative number",
          400,
        ),
      );
    }

    if (
      maxPrice !== undefined &&
      (maxPrice.trim() === "" ||
        !Number.isFinite(Number(maxPrice)) ||
        Number(maxPrice) < 0)
    ) {
      return next(
        new AppError(
          "maxPrice must be a valid non-negative number",
          400,
        ),
      );
    }

    if (
      minPrice !== undefined &&
      maxPrice !== undefined &&
      Number(minPrice) > Number(maxPrice)
    ) {
      return next(
        new AppError(
          "minPrice cannot be greater than maxPrice",
          400,
        ),
      );
    }

    // 3. Apply price filters
    if (minPrice !== undefined || maxPrice !== undefined) {
      filter.basePrice = {};

      if (minPrice !== undefined) {
        filter.basePrice.$gte = Number(minPrice);
      }

      if (maxPrice !== undefined) {
        filter.basePrice.$lte = Number(maxPrice);
      }
    }

    // 4. Sorting
    const sortOptions = {
      price_asc: { basePrice: 1 },
      price_desc: { basePrice: -1 },
      name_asc: { name: 1 },
      name_desc: { name: -1 },
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
    };

    const sortBy = req.query.sort || "newest";

    if (!sortOptions[sortBy]) {
      return next(
        new AppError(
          "Invalid sort value. Use price_asc, price_desc, name_asc, name_desc, newest, or oldest",
          400,
        ),
      );
    }

    // 5. Pagination
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 10;

    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return next(
        new AppError(
          "page must be positive and limit must be between 1 and 100",
          400,
        ),
      );
    }

    const skip = (page - 1) * limit;

    // 6. Execute queries
    const [pizzas, totalResults] = await Promise.all([
      Pizza.find(filter)
        .sort(sortOptions[sortBy])
        .skip(skip)
        .limit(limit),

      Pizza.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalResults / limit);

    // 7. Send response
    res.status(200).json({
      success: true,
      results: pizzas.length,
      pagination: {
        page,
        limit,
        totalResults,
        totalPages,
      },
      data: pizzas,
    });
  } catch (error) {
    next(error);
  }
}

// Get a single pizza by ID
async function getPizzaById(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return next(new AppError("Invalid pizza ID", 400));
    }

    const pizza = await Pizza.findById(req.params.id);

    if (!pizza) {
      return next(new AppError("Pizza not found", 404));
    }

    res.status(200).json({
      success: true,
      data: pizza,
    });
  } catch (error) {
    next(error);
  }
}

// Update a pizza
async function updatePizza(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return next(new AppError("Invalid pizza ID", 400));
    }

    const existingPizza = await Pizza.findById(req.params.id);
    if (!existingPizza) {
      return next(new AppError("Pizza not found", 404));
    }
    if (typeof req.body.image === "string" && req.body.image !== existingPizza.image) {
      await validatePizzaBlobUrl(req.body.image);
    }

    const updatedPizza = await Pizza.findByIdAndUpdate(
      req.params.id,
      req.body,
      {
        new: true,
        runValidators: true,
      },
    );

    if (!updatedPizza) {
      return next(new AppError("Pizza not found", 404));
    }

    if (existingPizza.image !== updatedPizza.image) {
      await pizzaBlobService.deletePizzaBlobIfUnreferenced(existingPizza.image, Pizza);
    }

    res.status(200).json({
      success: true,
      message: "Pizza updated successfully",
      data: updatedPizza,
    });
  } catch (error) {
    next(error);
  }
}

// Delete a pizza
async function deletePizza(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return next(new AppError("Invalid pizza ID", 400));
    }

    const deletedPizza = await Pizza.findByIdAndDelete(
      req.params.id,
    );

    if (!deletedPizza) {
      return next(new AppError("Pizza not found", 404));
    }

    await pizzaBlobService.deletePizzaBlobIfUnreferenced(deletedPizza.image, Pizza);

    res.status(200).json({
      success: true,
      message: "Pizza deleted successfully",
      data: deletedPizza,
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  authorizePizzaImageUpload,
  createPizza,
  getPizzaUploadTokenOptions,
  getAllPizzas,
  getPizzaById,
  updatePizza,
  deletePizza,
  getPizzaImageCallbackUrl,
  uploadPizzaImage,
  validateUploadPath,
};
