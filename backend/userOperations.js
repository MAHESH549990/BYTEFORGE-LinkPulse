const express=require("express");
const { Router } = require("express");
const router=express.Router({mergeParams:true});
const Link = require("../models/link.js");
const asyncWrap=require("../utils/asyncWrap.js");
const { isAuthenticate } = require("../middleware/userMiddleware.js");
const Campaign = require("../models/Campaign");
const Visit = require("../models/Visit.js");


router.get("/new/url",isAuthenticate,(req,res)=>{
  res.render("routes/newUrl.ejs");
});

router.post("/shorten/link", isAuthenticate, asyncWrap(async (req, res) => {
    try {
        const { originalUrl, customName } = req.body;

        // Check whether fields are empty
        if (typeof originalUrl !== "string" || typeof customName !== "string" || !originalUrl.trim() || !customName.trim()) {
            req.flash("error", "Please fill in all fields.");
            return res.redirect("/user/new/url");
        }

        // Validate the original URL
        let parsedUrl;

        try {
            parsedUrl = new URL(originalUrl.trim());
        } catch {
            req.flash("error", "Please enter a valid URL.");
            return res.redirect("/user/new/url");
        }

        if (!["http:", "https:"].includes(parsedUrl.protocol)) {
            req.flash("error", "Only HTTP and HTTPS URLs are allowed.");
            return res.redirect("/user/new/url");
        }

        // Normalize the custom name
        const shortUrl = customName.trim().toLowerCase();

        if (!/^[a-z0-9_-]{3,40}$/.test(shortUrl)) {
            req.flash("error", "Alias must be 3–40 characters using letters, numbers, hyphens, or underscores.");
            return res.redirect("/user/new/url");
        }

        // Check whether the custom name already exists
        const existingLink = await Link.findOne({ shortUrl });

        if (existingLink) {
            req.flash("error", "This custom name is already taken.");
            return res.redirect("/user/new/url");
        }

        // Save the link in MongoDB
        await Link.create({
            originalUrl: parsedUrl.href,
            shortUrl,
            createdBy: req.user._id
        });

        req.flash("success", "Your short URL has been created!");
        return res.redirect("/user/dashboard");

    } catch (err) {
        // Handle duplicate-name errors, including simultaneous requests
        if (err.code === 11000) {
            req.flash("error", "This custom name is already taken.");
            return res.redirect("/user/new/url");
        }

        console.error("Error creating short URL:", err);

        req.flash("error", "Something went wrong. Please try again.");
        return res.redirect("/user/new/url");
    }
}));



// GET: Show user's campaigns and available links
router.get("/campaigns", isAuthenticate, asyncWrap(async (req, res) => {
    try {
        const [campaigns, links] = await Promise.all([
            Campaign.find({ createdBy: req.user._id })
                .populate("links")
                .sort({ createdAt: -1 }),

            Link.find({ createdBy: req.user._id })
                .sort({ createdAt: -1 })
        ]);

        res.render("routes/campaigns.ejs", {
            user: req.user,
            campaigns,
            links
        });
    } catch (err) {
        console.error("Load campaigns error:", err);
        req.flash("error", "Unable to load your campaigns.");
        return res.redirect("/user/dashboard");
    }
}));

// POST: Create a campaign
router.post("/campaigns", isAuthenticate, asyncWrap( async (req, res) => {
    try {
        const name = (req.body.name || "").trim();
        const description = (req.body.description || "").trim();

        let selectedLinks = req.body.links || [];

        if (!Array.isArray(selectedLinks)) {
            selectedLinks = [selectedLinks];
        }

        selectedLinks = [...new Set(selectedLinks)];

        if (!name) {
            req.flash("error", "Campaign name is required.");
            return res.redirect("/user/campaigns");
        }

        // Only allow links owned by this user
        const ownedLinks = await Link.find({
            _id: { $in: selectedLinks },
            createdBy: req.user._id
        }).select("_id");

        // Reject invalid or links belonging to another user
        if (ownedLinks.length !== selectedLinks.length) {
            req.flash("error", "One or more selected links are invalid.");
            return res.redirect("/user/campaigns");
        }

        await Campaign.create({
            name,
            description,
            links: ownedLinks.map(link => link._id),
            createdBy: req.user._id
        });

        req.flash("success", "Campaign created successfully!");
        return res.redirect("/user/campaigns");

    } catch (err) {
        console.error("Create campaign error:", err);
        req.flash("error", "Unable to create campaign.");
        return res.redirect("/user/campaigns");
    }
}));

// POST: Delete a campaign owned by the logged-in user
router.post(
    "/campaigns/:id/delete",
    isAuthenticate,
    asyncWrap(
    async (req, res) => {
        try {
            const deletedCampaign = await Campaign.findOneAndDelete({
                _id: req.params.id,
                createdBy: req.user._id
            });

            if (!deletedCampaign) {
                req.flash("error", "Campaign not found.");
                return res.redirect("/user/campaigns");
            }

            req.flash("success", "Campaign deleted successfully!");
            return res.redirect("/user/campaigns");

        } catch (err) {
            console.error("Delete campaign error:", err);
            req.flash("error", "Unable to delete campaign.");
            return res.redirect("/user/campaigns");
        }
    }
));




// Redirect short URL to original URL
router.get("/links", isAuthenticate, asyncWrap(async (req, res) => {
    try {
        const links = await Link.find({
            createdBy: req.user._id
        }).sort({ createdAt: -1 });

        res.render("routes/showLinks.ejs", { links });

    } catch (err) {
        console.error("Error fetching links:", err);
        req.flash("error", "Unable to load your links.");
        res.redirect("/user/dashboard");
    }
}));
// visitors details 

router.get("/s/:shortUrl",asyncWrap(async (req, res) => {
    try {
        const link = await Link.findOne({
            shortUrl: req.params.shortUrl.toLowerCase()
        });

        if (!link) {
            return res.status(404).send("Short URL not found");
        }

        // Save details for this visit
        await Visit.create({
            link: link._id,
            visitedAt: new Date(),
            referrer: req.get("referer") || "Direct",
            userAgent: req.get("user-agent") || "Unknown"
        });

        // Increase the total click count
        link.clicks = (link.clicks || 0) + 1;
        await link.save();

        return res.redirect(link.originalUrl);

    } catch (err) {
        console.error("Click tracking error:", err);
        return res.status(500).send("Server error");
    }
}));




// Show all short links created by the logged-in user

router.get("/links/:id/analytics", isAuthenticate, asyncWrap( async (req, res) => {
    try {
        const link = await Link.findOne({
            _id: req.params.id,
            createdBy: req.user._id
        });

        if (!link) {
            return res.status(404).send("Link not found");
        }

        const visits = await Visit.find({
            link: link._id
        }).sort({ visitedAt: -1 });

        res.render("routes/linkAnalytics.ejs", {
            link,
            visits
        });

    } catch (err) {
        console.error("Analytics error:", err);
        res.status(500).send("Unable to load analytics");
    }
}));

function getIndiaDateKey(date) {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

router.get("/analytics", isAuthenticate, asyncWrap(async (req, res) => {
    try {
        const allowedPeriods = [7, 30, 90];
        const requestedDays = Number(req.query.days) || 7;
        const days = allowedPeriods.includes(requestedDays) ? requestedDays : 7;
        const indiaOffsetMs = (5 * 60 + 30) * 60 * 1000;
        const [year, month, day] = getIndiaDateKey(new Date()).split("-").map(Number);
        const todayStart = new Date(Date.UTC(year, month - 1, day) - indiaOffsetMs);
        const startDate = new Date(todayStart);
        startDate.setUTCDate(startDate.getUTCDate() - (days - 1));
        const endDate = new Date(todayStart);
        endDate.setUTCDate(endDate.getUTCDate() + 1);

        const links = await Link.find({ createdBy: req.user._id }).sort({ createdAt: -1 });
        const linkIds = links.map(link => link._id);
        const [visits, linkVisitCounts] = linkIds.length ? await Promise.all([
            Visit.find({ link: { $in: linkIds }, visitedAt: { $gte: startDate, $lt: endDate } }).sort({ visitedAt: -1 }),
            Visit.aggregate([
                { $match: { link: { $in: linkIds } } },
                { $group: { _id: "$link", count: { $sum: 1 } } }
            ])
        ]) : [[], []];

        const dailyMap = new Map();
        for (let i = 0; i < days; i++) {
            const date = new Date(startDate);
            date.setUTCDate(date.getUTCDate() + i);
            dailyMap.set(getIndiaDateKey(date), 0);
        }

        const browserCounts = {};
        const deviceCounts = {};
        const referrerCounts = {};
        for (const visit of visits) {
            const dateKey = getIndiaDateKey(visit.visitedAt);
            if (dailyMap.has(dateKey)) dailyMap.set(dateKey, dailyMap.get(dateKey) + 1);

            const ua = visit.userAgent || "";
            let browser = "Other";
            if (/EdgA?\//i.test(ua)) browser = "Edge";
            else if (/OPR\//i.test(ua)) browser = "Opera";
            else if (/SamsungBrowser\//i.test(ua)) browser = "Samsung Internet";
            else if (/FxiOS|Firefox\//i.test(ua)) browser = "Firefox";
            else if (/CriOS|Chrome\//i.test(ua)) browser = "Chrome";
            else if (/Safari\//i.test(ua)) browser = "Safari";

            let device = "Desktop";
            if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) device = "Tablet";
            else if (/iPhone|Android|Mobile/i.test(ua)) device = "Mobile";
            browserCounts[browser] = (browserCounts[browser] || 0) + 1;
            deviceCounts[device] = (deviceCounts[device] || 0) + 1;

            let referrer = visit.referrer || "Direct";
            if (referrer !== "Direct") {
                try { referrer = new URL(referrer).hostname.replace(/^www\./, "") || "Direct"; }
                catch { referrer = "Other"; }
            }
            referrerCounts[referrer] = (referrerCounts[referrer] || 0) + 1;
        }

        const visitsByLink = new Map(linkVisitCounts.map(item => [item._id.toString(), item.count]));
        const totalVisits = linkVisitCounts.reduce((sum, item) => sum + item.count, 0);
        const topLinks = [...links]
            .map(link => ({ ...link.toObject(), trackedVisits: visitsByLink.get(link._id.toString()) || 0 }))
            .sort((a, b) => b.trackedVisits - a.trackedVisits)
            .slice(0, 5);

        res.render("routes/analytics.ejs", {
            links, visits, days,
            totalClicks: totalVisits,
            linksWithVisits: visitsByLink.size,
            periodClicks: visits.length,
            dailyLabels: [...dailyMap.keys()],
            dailyClicks: [...dailyMap.values()],
            browserLabels: Object.keys(browserCounts),
            browserValues: Object.values(browserCounts),
            deviceLabels: Object.keys(deviceCounts),
            deviceValues: Object.values(deviceCounts),
            referrerLabels: Object.keys(referrerCounts),
            referrerValues: Object.values(referrerCounts),
            topLinks, recentVisits: visits.slice(0, 10)
        });
    } catch (err) {
        console.error("Analytics dashboard error:", err);
        res.status(500).send("Unable to load analytics dashboard");
    }
}));
module.exports=router;
