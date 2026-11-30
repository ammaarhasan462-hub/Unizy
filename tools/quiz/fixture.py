"""Real ECON0013 / POLS0001 rows (topics, counts and the first two topics' flashcards) for the Quiz e2e test."""
MODS = [
    {"code": "ECON0013", "title": "Microeconomics", "level": 5, "credits": 30, "department": "Economics", "summary": "", "uni": "ucl"},
    {"code": "POLS0001", "title": "International Conflict and Cooperation", "level": 5, "credits": 15, "department": "Political Science", "summary": "", "uni": "ucl"},
]
ET = ["Consumer Theory: Preferences and Utility", "Duality, Slutsky and Welfare Measures", "Choice under Uncertainty and Risk",
      "Producer Theory: Technology, Cost and Supply", "Competitive Markets and Partial Equilibrium Welfare", "Monopoly, Pricing and Market Power",
      "Game Theory and Oligopoly", "General Equilibrium and Welfare Economics", "Externalities, Public Goods and Information"]
PT = ["Realism: anarchy, power and the security dilemma", "Liberalism and constructivism", "Rationalist explanations for war", "Domestic politics and war",
      "Deterrence, coercion and nuclear weapons", "Alliances and the balance of power", "Economic interdependence, sanctions and conflict",
      "International cooperation and institutions", "Civil war and conflict resolution"]
COUNTS = [{"code": "ECON0013", "topic_pos": i, "title": t, "cards": 12, "recall": 5} for i, t in enumerate(ET)] + \
         [{"code": "POLS0001", "topic_pos": i, "title": t, "cards": 12 if i != 8 else 13, "recall": 5} for i, t in enumerate(PT)]
TOPICS = {
    "ECON0013": [{"position": 0, "title": ET[0], "summary": "Preference relations, utility representation, constrained utility maximisation, Marshallian demand and comparative statics for the consumer."},
                 {"position": 1, "title": ET[1], "summary": "Expenditure minimisation, Hicksian demand, the Slutsky equation, and compensating and equivalent variation for price changes."}]
                + [{"position": i, "title": t, "summary": ""} for i, t in enumerate(ET) if i > 1],
}
C = [
 (0, "Distinguish strong monotonicity from local non-satiation (LNS) of preferences.", "Strong monotonicity: more of every good (weakly more of all, strictly more of one) is strictly preferred. LNS is weaker: from any bundle there is a strictly preferred bundle arbitrarily close by. LNS rules out thick indifference curves and is what guarantees the budget is exhausted at the optimum."),
 (0, "State the Weak Axiom of Revealed Preference (WARP).", "If bundle x is chosen when y ≠ x was affordable, then y is never chosen in a situation where x is also affordable. WARP is the testable consistency condition behind the compensated law of demand."),
 (0, "Define the marginal rate of substitution and the interior optimality condition.", "MRS = −(∂u/∂x₁)/(∂u/∂x₂), the slope of the indifference curve. Because it is a ratio of marginal utilities, any increasing transformation of u leaves it unchanged. At an interior optimum: |MRS| = p₁/p₂."),
 (0, "Marshallian demands for Cobb–Douglas u = x₁ᵃx₂¹⁻ᵃ?", "x₁ = a·m/p₁ and x₂ = (1−a)·m/p₂. Expenditure shares are constant (a and 1−a), income elasticities equal 1 and cross-price effects are zero."),
 (0, "Demand for perfect complements u = min{x₁/a, x₂/b}?", "The optimum is at the kink, x₁/a = x₂/b, so x₁ = a·m/(a·p₁ + b·p₂) and x₂ = b·m/(a·p₁ + b·p₂). There is no substitution effect."),
 (0, "Demand for perfect substitutes u = a·x₁ + b·x₂?", "A corner solution: buy only good 1 (x₁ = m/p₁) if a/p₁ > b/p₂; only good 2 if a/p₁ < b/p₂; any affordable split if a/p₁ = b/p₂. Demand jumps when the price ratio crosses a/b."),
 (0, "List the properties of the indirect utility function v(p, m).", "v is continuous, homogeneous of degree zero in (p, m), non-increasing in each price, strictly increasing in m (under LNS) and quasi-convex in p."),
 (0, "What is the Lagrange multiplier λ at the utility-maximising bundle?", "By the envelope theorem λ = ∂v/∂m, the marginal utility of income. Unlike demand, λ depends on the chosen utility representation, so its size has no ordinal meaning."),
 (0, "Worked example: use Roy's identity on v = m²/(4p₁p₂) (from u = x₁x₂).", "∂v/∂p₁ = −m²/(4p₁²p₂) and ∂v/∂m = m/(2p₁p₂). Roy: x₁ = −(∂v/∂p₁)/(∂v/∂m) = m/(2p₁), the Cobb–Douglas demand with a = ½."),
 (0, "Define the income elasticity of demand and the categories it gives.", "η = (∂x/∂m)(m/x). η > 0: normal; η < 0: inferior; η > 1: luxury; 0 < η < 1: necessity. Engel aggregation: Σ sᵢηᵢ = 1, so not all goods can be inferior."),
 (0, "What do homothetic preferences imply for demand?", "Demand is proportional to income: x(p, m) = m·x(p, 1). Engel curves are rays through the origin and every income elasticity equals 1."),
 (0, "Which elasticity identity follows from homogeneity of degree zero of Marshallian demand?", "Euler's theorem gives Σⱼ εᵢⱼ + ηᵢ = 0: own- and cross-price elasticities plus the income elasticity sum to zero. There is no money illusion."),
 (1, "Define Hicksian (compensated) demand h(p, u).", "h(p, u) solves min p·x subject to u(x) ≥ u: the cheapest bundle that reaches utility u. It satisfies the compensated law of demand: ∂hᵢ/∂pᵢ ≤ 0."),
 (1, "State the four duality identities linking v, e, x and h.", "e(p, v(p, m)) = m; v(p, e(p, u)) = u; xᵢ(p, m) = hᵢ(p, v(p, m)); hᵢ(p, u) = xᵢ(p, e(p, u))."),
 (1, "Write the Slutsky equation in elasticity form.", "εᵢⱼ = εᵢⱼʰ − sⱼηᵢ, where sⱼ is the budget share of good j and ηᵢ the income elasticity of good i."),
 (1, "What are the properties of the Slutsky substitution matrix S?", "S is symmetric, negative semi-definite (so Sᵢᵢ ≤ 0) and Sp = 0 because h is homogeneous of degree zero in prices."),
 (1, "Worked example: expenditure function and Hicksian demand for u = x₁x₂.", "Invert v = m²/(4p₁p₂) = u to get e(p, u) = 2√(u·p₁p₂). By Shephard's lemma h₁ = √(u·p₂/p₁) and h₂ = √(u·p₁/p₂)."),
 (1, "How can CV and EV for a single price change be shown as areas?", "CV = ∫ h₁(p, u⁰) dp from p⁰ to p¹ (Hicksian demand at the original utility), and EV = the same integral using h₁(p, u¹)."),
 (1, "For a price rise of a normal good, how do |CV|, |ΔCS| and |EV| compare?", "|EV| ≤ |ΔCS| ≤ |CV|. They coincide when there are no income effects (quasi-linear utility)."),
 (1, "Why is the expenditure function concave in prices?", "Keeping the old bundle costs p′·h(p, u), linear in p′; re-optimising can only lower cost, so e lies below its tangent lines."),
 (1, "Why does a Laspeyres price index overstate the true rise in the cost of living?", "It prices the old bundle at new prices, ignoring substitution towards goods that became relatively cheaper, so it is biased upwards."),
 (1, "Distinguish Slutsky compensation from Hicks compensation.", "Slutsky: make the old bundle just affordable. Hicks: restore the old utility. For small price changes the two coincide."),
 (1, "Worked: x₁ = m/(2p₁), m = 100, p₁ rises from 1 to 2. Slutsky decomposition?", "Old x₁ = 50, new x₁ = 25. Compensated income 150 gives x₁ = 37.5. Substitution effect −12.5, income effect −12.5, total −25."),
 (1, "Define net substitutes and net complements.", "Net substitutes if ∂hᵢ/∂pⱼ > 0, net complements if < 0; by Slutsky symmetry the relation is mutual. With only two goods they must be net substitutes."),
]
CARDS = {"ECON0013": [{"id": 4472 + i, "topic_pos": tp, "front": f, "back": b, "diagram": None} for i, (tp, f, b) in enumerate(C)]}
