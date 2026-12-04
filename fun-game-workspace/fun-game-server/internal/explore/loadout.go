// Package explore implements the forest level's account loadout contract.
package explore

import "slices"

type trainer struct {
	ID           string  `json:"id"`
	EquippedSkin *string `json:"equippedSkin,omitempty"`
}
type companion struct {
	No int `json:"no"`
}

type selection struct {
	Version   int       `json:"version"`
	Trainer   trainer   `json:"trainer"`
	Companion companion `json:"companion"`
}

// The public write payload is a selection only; ownership is controlled by the App backend.
type loadout struct {
	Version int `json:"version"`
	Trainer struct {
		trainer
		OwnedSkins []string `json:"ownedSkins"`
	} `json:"trainer"`
	Companion companion `json:"companion"`
}

// Numbers in cocos-explore-map/assets/bundles/companions/catalog.json (forest v1).
var companionNumbers = [...]int{
	129, 130, 132, 133, 136, 137, 138, 139, 141, 143, 144, 147, 148, 150, 151, 152,
	153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 165, 166, 167, 168, 170, 171,
	172, 173, 174, 175, 176, 177, 178, 180, 181, 182, 183, 185, 186, 187, 188, 189,
	190, 191, 192, 193, 194, 196, 197, 199, 200, 202, 203, 204, 205, 208, 209, 210,
	211, 212, 214, 215, 218, 219, 220, 221, 222, 223, 224, 225, 227, 229, 230, 231,
	233, 234, 235, 237, 238, 239, 241, 242, 243, 245, 246, 247, 248, 249, 251, 252,
}

// ValidCompanionNo reports whether the forest client has assets for this card.
func ValidCompanionNo(no int) bool { return slices.Contains(companionNumbers[:], no) }

func (s selection) valid() bool {
	if s.Version != 1 || !ValidCompanionNo(s.Companion.No) || !ValidTrainerID(s.Trainer.ID) {
		return false
	}
	skin := s.Trainer.EquippedSkin
	return skin == nil || ValidSkinID(*skin)
}

// ValidTrainerID and ValidSkinID identify the trainer art shared by both games.
func ValidTrainerID(id string) bool {
	switch id {
	case "blue", "orange", "green", "purple":
		return true
	default:
		return false
	}
}

func ValidSkinID(id string) bool { return id == "classic" || id == "knight" }
